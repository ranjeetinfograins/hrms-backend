import type { Request, Response } from "express";
import { prisma } from "../../config/prisma.js";
import { verifyToken } from "../../utils/jwt.js";

export const getCallHistory = async (req: Request, res: Response): Promise<void> => {
  try {
    const token = req.headers.authorization?.replace("Bearer ", "");
    if (!token) {
      res.status(401).json({ message: "Authentication required" });
      return;
    }

    const { userId } = verifyToken(token);

    const calls = await prisma.callSession.findMany({
      where: {
        OR: [
          { hostId: userId },
          { participants: { some: { userId } } },
        ],
      },
      include: {
        host: { select: { id: true, name: true, email: true } },
        participants: {
          include: {
            user: { select: { id: true, name: true, email: true } },
          },
        },
      },
      orderBy: { createdAt: "desc" },
    });

    res.json({ calls });
  } catch (error) {
    console.error("Get call history error:", error);
    res.status(500).json({ message: "Failed to fetch call history" });
  }
};

export const initiateCall = async (req: Request, res: Response): Promise<void> => {
  try {
    const token = req.headers.authorization?.replace("Bearer ", "");
    if (!token) {
      res.status(401).json({ message: "Authentication required" });
      return;
    }

    const { userId } = verifyToken(token);
    const { targetUserId, targetUserIds, type = "VIDEO", conversationId } = req.body;

    let recipients: number[] = [];
    if (Array.isArray(targetUserIds) && targetUserIds.length > 0) {
      recipients = Array.from(new Set(targetUserIds.map(Number))).filter(
        (id) => !isNaN(id) && id > 0 && id !== userId
      );
    } else if (targetUserId) {
      recipients = [Number(targetUserId)];
    } else if (conversationId) {
      const conv = await prisma.conversation.findUnique({
        where: { id: Number(conversationId) },
        include: { participants: true },
      });
      if (conv) {
        recipients = conv.participants.map((p) => p.userId).filter((id) => id !== userId);
      }
    }

    if (recipients.length === 0) {
      res.status(400).json({ message: "Target user ID or valid group participants required" });
      return;
    }

    const channelName = `call-${Date.now()}-${Math.floor(Math.random() * 1000)}`;

    const call = await prisma.callSession.create({
      data: {
        channelName,
        conversationId: conversationId ? Number(conversationId) : null,
        hostId: userId,
        type: type === "AUDIO" ? "AUDIO" : "VIDEO",
        status: "RINGING",
        participants: {
          create: [
            { userId, status: "ACCEPTED", joinedAt: new Date() },
            ...recipients.map((recId) => ({
              userId: recId,
              status: "INVITED" as const,
            })),
          ],
        },
      },
      include: {
        host: { select: { id: true, name: true, email: true } },
        participants: {
          include: {
            user: { select: { id: true, name: true, email: true } },
          },
        },
      },
    });

    res.status(201).json({ call });
  } catch (error) {
    console.error("Initiate call error:", error);
    res.status(500).json({ message: "Failed to initiate call" });
  }
};

export const updateCallStatus = async (req: Request, res: Response): Promise<void> => {
  try {
    const token = req.headers.authorization?.replace("Bearer ", "");
    if (!token) {
      res.status(401).json({ message: "Authentication required" });
      return;
    }

    const callId = Number(req.params.id);
    const { status } = req.body;

    if (!status) {
      res.status(400).json({ message: "Status is required" });
      return;
    }

    const updateData: Record<string, unknown> = { status };
    if (status === "ACTIVE") updateData.startedAt = new Date();
    if (status === "ENDED" || status === "REJECTED" || status === "MISSED") {
      updateData.endedAt = new Date();
    }

    const updated = await prisma.callSession.update({
      where: { id: callId },
      data: updateData,
    });

    res.json({ call: updated });
  } catch (error) {
    console.error("Update call status error:", error);
    res.status(500).json({ message: "Failed to update call status" });
  }
};

export const deleteCallLog = async (req: Request, res: Response): Promise<void> => {
  try {
    const token = req.headers.authorization?.replace("Bearer ", "");
    if (!token) {
      res.status(401).json({ message: "Authentication required" });
      return;
    }

    const { userId } = verifyToken(token);
    const callId = Number(req.params.id);

    const call = await prisma.callSession.findUnique({
      where: { id: callId },
      include: { participants: true },
    });

    if (!call) {
      res.status(404).json({ message: "Call log not found" });
      return;
    }

    const currentUser = await prisma.user.findUnique({
      where: { id: userId },
      select: { role: { select: { name: true } } },
    });
    const isAdmin = currentUser?.role?.name?.toUpperCase().includes("ADMIN");
    const isHost = call.hostId === userId;
    const isParticipant = call.participants.some((p) => p.userId === userId);

    if (!isAdmin && !isHost && !isParticipant) {
      res.status(403).json({ message: "Not authorized to delete this call log" });
      return;
    }

    await prisma.callParticipant.deleteMany({
      where: { callSessionId: callId },
    });

    await prisma.callSession.delete({
      where: { id: callId },
    });

    res.json({ message: "Call log deleted successfully", id: callId });
  } catch (error) {
    console.error("Delete call log error:", error);
    res.status(500).json({ message: "Failed to delete call log" });
  }
};

export const clearAllCallLogs = async (req: Request, res: Response): Promise<void> => {
  try {
    const token = req.headers.authorization?.replace("Bearer ", "");
    if (!token) {
      res.status(401).json({ message: "Authentication required" });
      return;
    }

    const { userId } = verifyToken(token);
    const currentUser = await prisma.user.findUnique({
      where: { id: userId },
      select: { role: { select: { name: true } } },
    });
    const isAdmin = currentUser?.role?.name?.toUpperCase().includes("ADMIN");

    const callsToDelete = await prisma.callSession.findMany({
      where: isAdmin
        ? {}
        : {
            OR: [
              { hostId: userId },
              { participants: { some: { userId } } },
            ],
          },
      select: { id: true },
    });

    const callIds = callsToDelete.map((c) => c.id);

    if (callIds.length > 0) {
      await prisma.callParticipant.deleteMany({
        where: { callSessionId: { in: callIds } },
      });
      await prisma.callSession.deleteMany({
        where: { id: { in: callIds } },
      });
    }

    res.json({ message: "Call logs cleared successfully", count: callIds.length });
  } catch (error) {
    console.error("Clear call logs error:", error);
    res.status(500).json({ message: "Failed to clear call logs" });
  }
};

export const inviteParticipant = async (req: Request, res: Response): Promise<void> => {
  try {
    const token = req.headers.authorization?.replace("Bearer ", "");
    if (!token) {
      res.status(401).json({ message: "Authentication required" });
      return;
    }

    const { userId } = verifyToken(token);
    const callSessionId = Number(req.params.id);
    const { targetUserId } = req.body;

    if (!callSessionId || !targetUserId) {
      res.status(400).json({ message: "Call session ID and target user ID are required" });
      return;
    }

    if (Number(targetUserId) === userId) {
      res.status(400).json({ message: "Cannot invite yourself" });
      return;
    }

    const session = await prisma.callSession.findUnique({
      where: { id: callSessionId },
      include: {
        participants: true,
        conversation: { select: { name: true } },
      },
    });

    if (!session || (session.status !== "ACTIVE" && session.status !== "RINGING")) {
      res.status(404).json({ message: "Active call session not found" });
      return;
    }

    const isParticipant = session.participants.some(
      (p) => p.userId === userId && (p.status === "ACCEPTED" || session.hostId === userId)
    );
    if (!isParticipant) {
      res.status(403).json({ message: "You are not a participant in this call" });
      return;
    }

    const participant = await prisma.callParticipant.upsert({
      where: {
        callSessionId_userId: {
          callSessionId,
          userId: Number(targetUserId),
        },
      },
      create: {
        callSessionId,
        userId: Number(targetUserId),
        status: "INVITED",
      },
      update: {
        status: "INVITED",
        joinedAt: null,
        leftAt: null,
      },
      include: {
        user: { select: { id: true, name: true, email: true } },
      },
    });

    res.json({ message: "Participant invited successfully", participant });
  } catch (error) {
    console.error("Invite participant error:", error);
    res.status(500).json({ message: "Failed to invite participant" });
  }
};

export const getCallLiveKitToken = async (req: Request, res: Response): Promise<void> => {
  try {
    const token = req.headers.authorization?.replace("Bearer ", "");
    if (!token) {
      res.status(401).json({ message: "Authentication required" });
      return;
    }

    const { userId } = verifyToken(token);
    const callSessionId = Number(req.params.id);

    if (!callSessionId || isNaN(callSessionId)) {
      res.status(400).json({ message: "Valid call session ID is required" });
      return;
    }

    const session = await prisma.callSession.findUnique({
      where: { id: callSessionId },
      include: {
        participants: true,
        host: { select: { id: true, name: true, email: true } },
      },
    });

    if (!session || session.status === "ENDED" || session.status === "REJECTED") {
      res.status(404).json({ message: "Call session is not active or has ended" });
      return;
    }

    const isPermanent =
      session.channelName === "permanent-daily-standup" || session.channelName.startsWith("permanent-");

    let isMember = session.hostId === userId || session.participants.some((p) => p.userId === userId);
    if (!isMember && isPermanent) {
      // Auto-join participant for 24/7 permanent company standup
      await prisma.callParticipant.create({
        data: {
          callSessionId,
          userId,
          status: "ACCEPTED",
          joinedAt: new Date(),
        },
      }).catch(() => null);
      isMember = true;
    }

    if (!isMember) {
      res.status(403).json({ message: "You are not authorized to join this call" });
      return;
    }

    // Authoritative Group Call Participant Limit: Max 30 participants
    const { ensureLiveKitRoomCapacity, checkRoomCapacityAvailable } = await import("../../services/livekit.service.js");
    const MAX_GROUP_PARTICIPANTS = 30;
    await ensureLiveKitRoomCapacity(session.channelName, MAX_GROUP_PARTICIPANTS);

    const isSpaceAvailable = await checkRoomCapacityAvailable(session.channelName, MAX_GROUP_PARTICIPANTS);
    if (!isSpaceAvailable) {
      res.status(429).json({ message: "This group call has reached its maximum capacity of 30 participants." });
      return;
    }

    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, name: true, email: true, roleId: true },
    });

    if (!user) {
      res.status(404).json({ message: "User not found" });
      return;
    }

    const livekitUrl = process.env.LIVEKIT_URL || process.env.NEXT_PUBLIC_LIVEKIT_URL || "";
    const livekitApiKey = process.env.LIVEKIT_API_KEY || "";
    const livekitApiSecret = process.env.LIVEKIT_API_SECRET || "";

    if (!livekitApiKey || !livekitApiSecret) {
      res.status(500).json({ message: "LiveKit server keys are not configured" });
      return;
    }

    const { AccessToken, TrackSource } = await import("livekit-server-sdk");
    const at = new AccessToken(livekitApiKey, livekitApiSecret, {
      identity: String(user.id),
      name: user.name,
      ttl: "4h",
      metadata: JSON.stringify({
        userId: user.id,
        email: user.email,
        name: user.name,
        roleId: user.roleId,
        callSessionId: session.id,
      }),
    });

    at.addGrant({
      room: session.channelName,
      roomJoin: true,
      canPublish: true,
      canSubscribe: true,
      canPublishData: true,
      canPublishSources: [
        TrackSource.CAMERA,
        TrackSource.MICROPHONE,
        TrackSource.SCREEN_SHARE,
        TrackSource.SCREEN_SHARE_AUDIO,
      ],
    });

    const livekitToken = await at.toJwt();

    res.json({
      token: livekitToken,
      url: livekitUrl,
      roomName: session.channelName,
      callSessionId: session.id,
    });
  } catch (error) {
    console.error("Get call LiveKit token error:", error);
    res.status(500).json({ message: "Failed to generate LiveKit token for call" });
  }
};


