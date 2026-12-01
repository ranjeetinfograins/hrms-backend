import { RoomServiceClient, TrackSource } from "livekit-server-sdk";

const livekitUrl = process.env.LIVEKIT_URL || process.env.NEXT_PUBLIC_LIVEKIT_URL || "";
const livekitApiKey = process.env.LIVEKIT_API_KEY || "";
const livekitApiSecret = process.env.LIVEKIT_API_SECRET || "";

let roomServiceClient: RoomServiceClient | null = null;

export function getRoomServiceClient(): RoomServiceClient | null {
  if (!livekitUrl || !livekitApiKey || !livekitApiSecret) return null;
  if (!roomServiceClient) {
    const httpUrl = livekitUrl.replace(/^ws(s)?:\/\//i, (match, s) => (s ? "https://" : "http://"));
    roomServiceClient = new RoomServiceClient(httpUrl, livekitApiKey, livekitApiSecret);
  }
  return roomServiceClient;
}

/**
 * Ensures a LiveKit room is initialized with the authoritative capacity limit.
 * Group calls: max 30 participants.
 * Scheduled meetings: max 40 participants.
 */
export async function ensureLiveKitRoomCapacity(roomName: string, maxParticipants: number): Promise<void> {
  const client = getRoomServiceClient();
  if (!client) return;

  try {
    await client.createRoom({
      name: roomName,
      maxParticipants,
      emptyTimeout: 10 * 60, // 10 minutes
      departureTimeout: 20, // 20 seconds
    });
  } catch (err: any) {
    // If room already exists, update metadata or ignore duplicate
    if (!err?.message?.includes("already exists")) {
      console.warn(`[LiveKit SFU] Notice setting capacity for room ${roomName}:`, err?.message || err);
    }
  }
}

/**
 * Authoritatively verify that the room has not exceeded capacity before issuing a join token.
 */
export async function checkRoomCapacityAvailable(roomName: string, maxParticipants: number): Promise<boolean> {
  const client = getRoomServiceClient();
  if (!client) return true; // If LiveKit cloud client is unavailable, allow fallback to DB checks

  try {
    const participants = await client.listParticipants(roomName);
    return participants.length < maxParticipants;
  } catch {
    // If room has not been created yet in LiveKit, it has 0 participants
    return true;
  }
}

/**
 * Authoritatively revoke or grant screen share publishing permissions on the LiveKit SFU.
 * When a user is permitted to share, canPublishSources includes SCREEN_SHARE.
 * When not permitted, canPublishSources is restricted to CAMERA & MICROPHONE.
 */
export async function updateParticipantScreenSharePermission(
  roomName: string,
  participantIdentity: string,
  canShareScreen: boolean
): Promise<void> {
  const client = getRoomServiceClient();
  if (!client) return;

  try {
    const sources = canShareScreen
      ? [TrackSource.CAMERA, TrackSource.MICROPHONE, TrackSource.SCREEN_SHARE, TrackSource.SCREEN_SHARE_AUDIO]
      : [TrackSource.CAMERA, TrackSource.MICROPHONE];

    await client.updateParticipant(roomName, participantIdentity, {
      permission: {
        canPublish: true,
        canSubscribe: true,
        canPublishData: true,
        canPublishSources: sources,
      },
    });
  } catch (err: any) {
    console.warn(`[LiveKit SFU] Error updating screen share permissions for ${participantIdentity}:`, err?.message || err);
  }
}

/**
 * Checks how many participants in a LiveKit room are currently publishing a SCREEN_SHARE track.
 */
export async function getActiveScreenSharerCountFromLiveKit(roomName: string): Promise<number> {
  const client = getRoomServiceClient();
  if (!client) return 0;

  try {
    const participants = await client.listParticipants(roomName);
    let count = 0;
    for (const p of participants) {
      const hasScreenTrack = p.tracks?.some(
        (t) => t.source === TrackSource.SCREEN_SHARE && !t.muted
      );
      if (hasScreenTrack) {
        count++;
      }
    }
    return count;
  } catch {
    return 0;
  }
}
