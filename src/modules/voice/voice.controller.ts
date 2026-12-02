import type { Request, Response } from "express";
import { prisma } from "../../config/prisma.js";
import { authenticateUser } from "../../middleware/auth.middleware.js";
import { createNotificationsForUsers } from "../../controllers/notification.controller.js";

const DEFAULT_VOICE_CATEGORIES = [
  {
    name: "Work Environment",
    description: "Workspace culture, ergonomics, and day-to-day environment",
    isConfidential: false,
  },
  {
    name: "Management & Leadership",
    description: "Feedback regarding team leadership, communication, and processes",
    isConfidential: false,
  },
  {
    name: "HR & Policies",
    description: "Leave, attendance, payroll, and HR policy feedback",
    isConfidential: false,
  },
  {
    name: "Tools & Infrastructure",
    description: "Hardware, software, IT support, and workspace tools",
    isConfidential: false,
  },
  {
    name: "Workplace Ethics & Confidential",
    description: "Sensitive or confidential grievances requiring strict privacy",
    isConfidential: true,
  },
  {
    name: "Team Appreciation & Ideas",
    description: "Kudos, recognition, and improvement suggestions",
    isConfidential: false,
  },
];

async function ensureDefaultCategories() {
  const count = await prisma.voiceCategory.count();
  if (count === 0) {
    await prisma.voiceCategory.createMany({
      data: DEFAULT_VOICE_CATEGORIES,
      skipDuplicates: true,
    });
  }
}

function getRoleName(user: { role?: { name?: string } | null }): string {
  return (user?.role?.name || "").trim().toUpperCase();
}

function isSuperAdminUser(user: { roleId?: number; role?: { name?: string } | null }): boolean {
  return getRoleName(user) === "SUPER_ADMIN" || user.roleId === 1;
}

function isAdminOrHrUser(user: { roleId?: number; role?: { name?: string } | null }): boolean {
  const r = getRoleName(user);
  return isSuperAdminUser(user) || r === "ADMIN" || r === "HR" || r === "HR_ADMIN";
}

function maskSubmissionForViewer(submission: any, viewer: { id: number; roleId?: number; role?: { name?: string } | null }) {
  const isOwner = submission.employeeId === viewer.id;
  const hideIdentity = submission.isAnonymous && !isOwner;

  return {
    ...submission,
    employee: hideIdentity
      ? {
          id: null,
          name: "Anonymous Employee",
          email: null,
          designation: null,
        }
      : submission.employee,
  };
}

function generateReferenceId(seqId: number): string {
  const year = new Date().getFullYear();
  return `EV-${year}-${String(seqId).padStart(4, "0")}`;
}

export async function getVoiceMeta(req: Request, res: Response) {
  const user = await authenticateUser(req, res);
  if (!user) return;

  await ensureDefaultCategories();

  const isSuperAdmin = isSuperAdminUser(user);
  const isHandler = isAdminOrHrUser(user);

  const [categories, departments, assignees] = await Promise.all([
    prisma.voiceCategory.findMany({
      where: isSuperAdmin ? {} : { isActive: true },
      orderBy: { name: "asc" },
    }),
    prisma.department.findMany({
      where: { status: true },
      select: { id: true, name: true, code: true },
      orderBy: { name: "asc" },
    }),
    isHandler
      ? prisma.user.findMany({
          where: { status: "ACTIVE" },
          select: {
            id: true,
            name: true,
            email: true,
            role: { select: { name: true } },
            designation: { select: { name: true } },
          },
          orderBy: { name: "asc" },
        })
      : Promise.resolve([]),
  ]);

  res.json({
    categories,
    departments,
    assignees,
    permissions: {
      isSuperAdmin,
      isAdminOrHr: isHandler,
      canManageCategories: isSuperAdmin,
      canViewReports: isSuperAdmin,
      canViewAllSubmissions: isSuperAdmin,
    },
  });
}

export async function listVoiceCategories(req: Request, res: Response) {
  const user = await authenticateUser(req, res);
  if (!user) return;

  await ensureDefaultCategories();
  const isSuperAdmin = isSuperAdminUser(user);

  const categories = await prisma.voiceCategory.findMany({
    where: isSuperAdmin ? {} : { isActive: true },
    include: {
      _count: { select: { submissions: true } },
    },
    orderBy: { name: "asc" },
  });

  res.json({ categories });
}

export async function createVoiceCategory(req: Request, res: Response) {
  const user = await authenticateUser(req, res);
  if (!user) return;

  if (!isSuperAdminUser(user)) {
    res.status(403).json({ message: "Only Super Admin can manage feedback categories" });
    return;
  }

  const { name, description, isConfidential, isActive } = req.body ?? {};
  if (!name || typeof name !== "string" || !name.trim()) {
    res.status(400).json({ message: "Category name is required" });
    return;
  }

  const trimmedName = name.trim();
  const existing = await prisma.voiceCategory.findUnique({ where: { name: trimmedName } });
  if (existing) {
    res.status(409).json({ message: "A category with this name already exists" });
    return;
  }

  const category = await prisma.voiceCategory.create({
    data: {
      name: trimmedName,
      description: typeof description === "string" ? description.trim() || null : null,
      isConfidential: Boolean(isConfidential),
      isActive: isActive !== undefined ? Boolean(isActive) : true,
    },
    include: { _count: { select: { submissions: true } } },
  });

  res.status(201).json({ category });
}

export async function updateVoiceCategory(req: Request, res: Response) {
  const user = await authenticateUser(req, res);
  if (!user) return;

  if (!isSuperAdminUser(user)) {
    res.status(403).json({ message: "Only Super Admin can update feedback categories" });
    return;
  }

  const id = Number(req.params.id);
  if (isNaN(id)) {
    res.status(400).json({ message: "Invalid category ID" });
    return;
  }

  const { name, description, isConfidential, isActive } = req.body ?? {};

  const data: Record<string, any> = {};
  if (typeof name === "string" && name.trim()) data.name = name.trim();
  if (description !== undefined) {
    data.description = typeof description === "string" ? description.trim() || null : null;
  }
  if (isConfidential !== undefined) data.isConfidential = Boolean(isConfidential);
  if (isActive !== undefined) data.isActive = Boolean(isActive);

  const category = await prisma.voiceCategory.update({
    where: { id },
    data,
    include: { _count: { select: { submissions: true } } },
  });

  res.json({ category });
}

export async function deleteVoiceCategory(req: Request, res: Response) {
  const user = await authenticateUser(req, res);
  if (!user) return;

  if (!isSuperAdminUser(user)) {
    res.status(403).json({ message: "Only Super Admin can delete feedback categories" });
    return;
  }

  const id = Number(req.params.id);
  if (isNaN(id)) {
    res.status(400).json({ message: "Invalid category ID" });
    return;
  }

  const usageCount = await prisma.voiceSubmission.count({ where: { categoryId: id } });
  if (usageCount > 0) {
    res.status(400).json({
      message: "Category has existing submissions. Deactivate it instead of deleting.",
    });
    return;
  }

  await prisma.voiceCategory.delete({ where: { id } });
  res.json({ message: "Category deleted" });
}

export async function listVoiceSubmissions(req: Request, res: Response) {
  const user = await authenticateUser(req, res);
  if (!user) return;

  const isSuperAdmin = isSuperAdminUser(user);
  const isAdminHr = isAdminOrHrUser(user);

  const {
    scope = isSuperAdmin ? "all" : "mine",
    search,
    type,
    categoryId,
    status,
    priority,
    departmentId,
    dateFrom,
    dateTo,
    page = "1",
    limit = "15",
  } = req.query as Record<string, string | undefined>;

  const pageNum = Math.max(1, Number(page) || 1);
  const limitNum = Math.min(100, Math.max(1, Number(limit) || 15));

  // Build RBAC visibility + per-side soft-delete filter
  const accessConditions: any[] = [];
  if (scope === "mine") {
    accessConditions.push({ employeeId: user.id, deletedByEmployeeAt: null });
  } else if (scope === "assigned") {
    accessConditions.push({ assignedToId: user.id, deletedByAssigneeAt: null });
  } else if (isSuperAdmin) {
    // Super Admin sees all submissions not soft-deleted by Super Admin (including ones employee removed from their own side)
    accessConditions.push({ deletedByAdminAt: null });
  } else if (isAdminHr) {
    // Admin/HR can see non-confidential submissions, OR confidential ones assigned to them or created by them
    accessConditions.push({
      OR: [
        { isConfidential: false, deletedByAdminAt: null },
        { assignedToId: user.id, deletedByAssigneeAt: null },
        { employeeId: user.id, deletedByEmployeeAt: null },
      ],
    });
  } else {
    // Regular employee: strictly only own submissions not deleted from their side
    accessConditions.push({ employeeId: user.id, deletedByEmployeeAt: null });
  }

  const filterConditions: any[] = [...accessConditions];

  if (type && type !== "ALL") {
    filterConditions.push({ type });
  }
  if (categoryId && categoryId !== "ALL") {
    const cid = Number(categoryId);
    if (!isNaN(cid)) filterConditions.push({ categoryId: cid });
  }
  if (priority && priority !== "ALL") {
    filterConditions.push({ priority });
  }
  if (departmentId && departmentId !== "ALL") {
    const did = Number(departmentId);
    if (!isNaN(did)) filterConditions.push({ departmentId: did });
  }
  if (dateFrom || dateTo) {
    const createdAt: Record<string, Date> = {};
    if (dateFrom) {
      const d = new Date(dateFrom);
      if (!isNaN(d.getTime())) createdAt.gte = d;
    }
    if (dateTo) {
      const d = new Date(dateTo);
      if (!isNaN(d.getTime())) {
        d.setHours(23, 59, 59, 999);
        createdAt.lte = d;
      }
    }
    if (Object.keys(createdAt).length > 0) {
      filterConditions.push({ createdAt });
    }
  }
  if (search && search.trim()) {
    const q = search.trim();
    filterConditions.push({
      OR: [
        { referenceId: { contains: q } },
        { subject: { contains: q } },
        {
          AND: [
            { isAnonymous: false },
            { employee: { name: { contains: q } } },
          ],
        },
      ],
    });
  }

  const summaryWhere = filterConditions.length > 0 ? { AND: filterConditions } : {};
  const listConditions = [...filterConditions];
  if (status && status !== "ALL") {
    listConditions.push({ status });
  }
  const listWhere = listConditions.length > 0 ? { AND: listConditions } : {};

  const [submissions, total, statusGroups] = await Promise.all([
    prisma.voiceSubmission.findMany({
      where: listWhere,
      include: {
        category: { select: { id: true, name: true, isConfidential: true } },
        department: { select: { id: true, name: true, code: true } },
        employee: {
          select: {
            id: true,
            name: true,
            email: true,
            designation: { select: { name: true } },
          },
        },
        assignedTo: {
          select: {
            id: true,
            name: true,
            email: true,
            designation: { select: { name: true } },
          },
        },
        _count: { select: { messages: true } },
      },
      orderBy: { createdAt: "desc" },
      skip: (pageNum - 1) * limitNum,
      take: limitNum,
    }),
    prisma.voiceSubmission.count({ where: listWhere }),
    prisma.voiceSubmission.groupBy({
      by: ["status"],
      where: summaryWhere,
      _count: { _all: true },
    }),
  ]);

  const countsByStatus: Record<string, number> = {
    NEW: 0,
    UNDER_REVIEW: 0,
    IN_PROGRESS: 0,
    RESOLVED: 0,
    REJECTED: 0,
  };
  let summaryTotal = 0;
  for (const row of statusGroups) {
    countsByStatus[row.status] = row._count._all;
    summaryTotal += row._count._all;
  }

  res.json({
    submissions: submissions.map((s) => maskSubmissionForViewer(s, user)),
    total,
    page: pageNum,
    pageSize: limitNum,
    totalPages: Math.max(1, Math.ceil(total / limitNum)),
    summary: {
      total: status && status !== "ALL" ? total : summaryTotal,
      newCount: countsByStatus.NEW,
      underReviewCount: countsByStatus.UNDER_REVIEW,
      inProgressCount: countsByStatus.IN_PROGRESS,
      resolvedCount: countsByStatus.RESOLVED,
      rejectedCount: countsByStatus.REJECTED,
    },
  });
}

export async function createVoiceSubmission(req: Request, res: Response) {
  const user = await authenticateUser(req, res);
  if (!user) return;

  await ensureDefaultCategories();

  const {
    type = "FEEDBACK",
    categoryId,
    departmentId,
    subject,
    description,
    priority = "MEDIUM",
    isAnonymous = false,
    isConfidential = false,
  } = req.body ?? {};

  if (!subject || typeof subject !== "string" || !subject.trim()) {
    res.status(400).json({ message: "Subject is required" });
    return;
  }
  if (!description || typeof description !== "string" || !description.trim()) {
    res.status(400).json({ message: "Description is required" });
    return;
  }

  const catId = Number(categoryId);
  if (isNaN(catId)) {
    res.status(400).json({ message: "Please select a valid category" });
    return;
  }

  const category = await prisma.voiceCategory.findUnique({ where: { id: catId } });
  if (!category || !category.isActive) {
    res.status(400).json({ message: "Selected category is invalid or inactive" });
    return;
  }

  // Resolve department automatically from employee's profile if not explicitly provided
  let resolvedDeptId: number | null = departmentId ? Number(departmentId) : null;
  if (!resolvedDeptId) {
    const profile = await prisma.employeeProfile.findUnique({
      where: { userId: user.id },
      select: { departmentId: true },
    });
    resolvedDeptId = profile?.departmentId ?? null;
  }

  const confidentialFlag = Boolean(isConfidential) || category.isConfidential;
  const tempRef = `EV-TMP-${Date.now()}-${Math.floor(Math.random() * 1000)}`;

  const created = await prisma.$transaction(async (tx) => {
    const row = await tx.voiceSubmission.create({
      data: {
        referenceId: tempRef,
        employeeId: user.id,
        categoryId: catId,
        departmentId: resolvedDeptId,
        type,
        subject: subject.trim(),
        description: description.trim(),
        priority,
        isAnonymous: Boolean(isAnonymous),
        isConfidential: confidentialFlag,
        status: "NEW",
      },
    });

    const referenceId = generateReferenceId(row.id);
    return tx.voiceSubmission.update({
      where: { id: row.id },
      data: { referenceId },
      include: {
        category: { select: { id: true, name: true, isConfidential: true } },
        department: { select: { id: true, name: true, code: true } },
        employee: { select: { id: true, name: true, email: true } },
      },
    });
  });

  // Notify Super Admins about new Employee Voice submission
  prisma.user
    .findMany({
      where: { status: "ACTIVE", role: { name: "SUPER_ADMIN" }, NOT: { id: user.id } },
      select: { id: true },
    })
    .then((admins) => {
      if (admins.length > 0) {
        const who = Boolean(isAnonymous) ? "Anonymous Employee" : user.name;
        return createNotificationsForUsers(
          admins.map((a) => a.id),
          "EMPLOYEE_VOICE",
          `New Employee Voice (${created.referenceId})`,
          `${who} submitted ${type.toLowerCase()}: "${created.subject}"`,
          `/dashboard/voice`
        );
      }
    })
    .catch((err) => console.error("[Voice] Notification error:", err));

  res.status(201).json({
    message: "Submission received successfully",
    submission: created,
  });
}

export async function getVoiceSubmissionDetail(req: Request, res: Response) {
  const user = await authenticateUser(req, res);
  if (!user) return;

  const id = Number(req.params.id);
  if (isNaN(id)) {
    res.status(400).json({ message: "Invalid submission ID" });
    return;
  }

  const isSuperAdmin = isSuperAdminUser(user);
  const isAdminHr = isAdminOrHrUser(user);

  const submission = await prisma.voiceSubmission.findUnique({
    where: { id },
    include: {
      category: { select: { id: true, name: true, isConfidential: true } },
      department: { select: { id: true, name: true, code: true } },
      employee: {
        select: {
          id: true,
          name: true,
          email: true,
          designation: { select: { name: true } },
        },
      },
      assignedTo: {
        select: {
          id: true,
          name: true,
          email: true,
          designation: { select: { name: true } },
        },
      },
      messages: {
        where: isSuperAdmin || isAdminHr ? {} : { isInternal: false },
        include: {
          sender: {
            select: {
              id: true,
              name: true,
              role: { select: { name: true } },
            },
          },
        },
        orderBy: { createdAt: "asc" },
      },
    },
  });

  if (!submission) {
    res.status(404).json({ message: "Submission not found" });
    return;
  }

  const isOwner = submission.employeeId === user.id;
  const isAssignee = submission.assignedToId === user.id;

  // Enforce RBAC and confidential complaint protection
  if (!isSuperAdmin && !isOwner && !isAssignee) {
    if (!isAdminHr || submission.isConfidential) {
      res.status(403).json({ message: "You do not have permission to view this submission" });
      return;
    }
  }

  // Strip internal notes if the viewer is the employee owner (and not Super Admin / assigned handler)
  const canSeeInternalNotes = isSuperAdmin || (isAdminHr && !isOwner) || isAssignee;
  const filteredMessages = (submission.messages || [])
    .filter((m) => canSeeInternalNotes || !m.isInternal)
    .map((m) => {
      if (submission.isAnonymous && m.senderId === submission.employeeId && !isOwner) {
        return {
          ...m,
          sender: { id: null, name: "Anonymous Employee", role: { name: "EMPLOYEE" } },
        };
      }
      return m;
    });

  res.json({
    submission: {
      ...maskSubmissionForViewer(submission, user),
      messages: filteredMessages,
    },
  });
}

export async function updateVoiceSubmission(req: Request, res: Response) {
  const user = await authenticateUser(req, res);
  if (!user) return;

  const id = Number(req.params.id);
  if (isNaN(id)) {
    res.status(400).json({ message: "Invalid submission ID" });
    return;
  }

  const existing = await prisma.voiceSubmission.findUnique({ where: { id } });
  if (!existing) {
    res.status(404).json({ message: "Submission not found" });
    return;
  }

  const isSuperAdmin = isSuperAdminUser(user);
  const isAdminHr = isAdminOrHrUser(user);
  const isAssignee = existing.assignedToId === user.id;

  if (!isSuperAdmin && !isAssignee && !(isAdminHr && !existing.isConfidential)) {
    res.status(403).json({ message: "Not authorized to update this submission" });
    return;
  }

  const { status, priority, assignedToId, actionTaken, resolutionReason } = req.body ?? {};
  const data: Record<string, any> = {};

  if (status) {
    if ((status === "RESOLVED" || status === "REJECTED") && !resolutionReason?.trim() && !existing.resolutionReason) {
      res.status(400).json({ message: `Please provide a reason when marking as ${status.toLowerCase()}` });
      return;
    }
    data.status = status;
    if (status === "RESOLVED" || status === "REJECTED") {
      data.resolvedAt = new Date();
    } else {
      data.resolvedAt = null;
    }
  }
  if (priority) data.priority = priority;
  if (assignedToId !== undefined) {
    data.assignedToId = assignedToId ? Number(assignedToId) : null;
  }
  if (actionTaken !== undefined) {
    data.actionTaken = typeof actionTaken === "string" ? actionTaken.trim() || null : null;
  }
  if (resolutionReason !== undefined) {
    data.resolutionReason = typeof resolutionReason === "string" ? resolutionReason.trim() || null : null;
  }

  const updated = await prisma.voiceSubmission.update({
    where: { id },
    data,
    include: {
      category: { select: { id: true, name: true, isConfidential: true } },
      department: { select: { id: true, name: true, code: true } },
      employee: {
        select: {
          id: true,
          name: true,
          email: true,
          designation: { select: { name: true } },
        },
      },
      assignedTo: {
        select: {
          id: true,
          name: true,
          email: true,
          designation: { select: { name: true } },
        },
      },
    },
  });

  // Notify assignee if newly assigned
  if (assignedToId && Number(assignedToId) !== existing.assignedToId && Number(assignedToId) !== user.id) {
    createNotificationsForUsers(
      [Number(assignedToId)],
      "EMPLOYEE_VOICE",
      `Assigned Employee Voice (${updated.referenceId})`,
      `You were assigned case "${updated.subject}"`,
      `/dashboard/voice`
    ).catch(() => {});
  }

  // Notify employee if status changed
  if (status && status !== existing.status && existing.employeeId !== user.id) {
    createNotificationsForUsers(
      [existing.employeeId],
      "EMPLOYEE_VOICE",
      `Voice Update (${updated.referenceId})`,
      `Your submission "${updated.subject}" status changed to ${status.replace("_", " ")}`,
      `/dashboard/voice`
    ).catch(() => {});
  }

  res.json({ submission: maskSubmissionForViewer(updated, user) });
}

export async function addVoiceMessage(req: Request, res: Response) {
  const user = await authenticateUser(req, res);
  if (!user) return;

  const id = Number(req.params.id);
  if (isNaN(id)) {
    res.status(400).json({ message: "Invalid submission ID" });
    return;
  }

  const { message, isInternal = false } = req.body ?? {};
  if (!message || typeof message !== "string" || !message.trim()) {
    res.status(400).json({ message: "Message cannot be empty" });
    return;
  }

  const submission = await prisma.voiceSubmission.findUnique({ where: { id } });
  if (!submission) {
    res.status(404).json({ message: "Submission not found" });
    return;
  }

  const isSuperAdmin = isSuperAdminUser(user);
  const isAdminHr = isAdminOrHrUser(user);
  const isOwner = submission.employeeId === user.id;
  const isAssignee = submission.assignedToId === user.id;

  if (!isSuperAdmin && !isOwner && !isAssignee && !(isAdminHr && !submission.isConfidential)) {
    res.status(403).json({ message: "Not authorized to reply to this submission" });
    return;
  }

  const internalFlag = Boolean(isInternal) && (isSuperAdmin || isAssignee || (isAdminHr && !isOwner));

  const createdMsg = await prisma.voiceMessage.create({
    data: {
      submissionId: id,
      senderId: user.id,
      message: message.trim(),
      isInternal: internalFlag,
    },
    include: {
      sender: {
        select: {
          id: true,
          name: true,
          role: { select: { name: true } },
        },
      },
    },
  });

  // Notify the other party for public replies
  if (!internalFlag) {
    if (isOwner && submission.assignedToId && submission.assignedToId !== user.id) {
      createNotificationsForUsers(
        [submission.assignedToId],
        "EMPLOYEE_VOICE",
        `New Reply (${submission.referenceId})`,
        `Employee replied on "${submission.subject}"`,
        `/dashboard/voice`
      ).catch(() => {});
    } else if (!isOwner && submission.employeeId !== user.id) {
      createNotificationsForUsers(
        [submission.employeeId],
        "EMPLOYEE_VOICE",
        `New Response (${submission.referenceId})`,
        `You received a response on "${submission.subject}"`,
        `/dashboard/voice`
      ).catch(() => {});
    }
  }

  const responseMsg =
    submission.isAnonymous && createdMsg.senderId === submission.employeeId && !isOwner
      ? { ...createdMsg, sender: { id: null, name: "Anonymous Employee", role: { name: "EMPLOYEE" } } }
      : createdMsg;

  res.status(201).json({ message: responseMsg });
}

export async function getVoiceReports(req: Request, res: Response) {
  const user = await authenticateUser(req, res);
  if (!user) return;

  if (!isSuperAdminUser(user)) {
    res.status(403).json({ message: "Only Super Admin can view Employee Voice reports" });
    return;
  }

  const reportWhere = { deletedByAdminAt: null };
  const [byStatus, byType, byPriority, byCategoryRaw, byDepartmentRaw, categories, departments] =
    await Promise.all([
      prisma.voiceSubmission.groupBy({ by: ["status"], where: reportWhere, _count: { _all: true } }),
      prisma.voiceSubmission.groupBy({ by: ["type"], where: reportWhere, _count: { _all: true } }),
      prisma.voiceSubmission.groupBy({ by: ["priority"], where: reportWhere, _count: { _all: true } }),
      prisma.voiceSubmission.groupBy({ by: ["categoryId"], where: reportWhere, _count: { _all: true } }),
      prisma.voiceSubmission.groupBy({ by: ["departmentId"], where: reportWhere, _count: { _all: true } }),
      prisma.voiceCategory.findMany({ select: { id: true, name: true } }),
      prisma.department.findMany({ select: { id: true, name: true } }),
    ]);

  const catMap = new Map(categories.map((c) => [c.id, c.name]));
  const deptMap = new Map(departments.map((d) => [d.id, d.name]));

  const total = byStatus.reduce((sum, r) => sum + r._count._all, 0);

  res.json({
    total,
    byStatus: byStatus.map((r) => ({ label: r.status, count: r._count._all })),
    byType: byType.map((r) => ({ label: r.type, count: r._count._all })),
    byPriority: byPriority.map((r) => ({ label: r.priority, count: r._count._all })),
    byCategory: byCategoryRaw.map((r) => ({
      label: catMap.get(r.categoryId) || "Uncategorized",
      count: r._count._all,
    })),
    byDepartment: byDepartmentRaw.map((r) => ({
      label: r.departmentId ? deptMap.get(r.departmentId) || "Other" : "Unassigned",
      count: r._count._all,
    })),
  });
}

export async function deleteVoiceSubmission(req: Request, res: Response) {
  const user = await authenticateUser(req, res);
  if (!user) return;

  const id = Number(req.params.id);
  if (isNaN(id)) {
    res.status(400).json({ message: "Invalid submission ID" });
    return;
  }

  const existing = await prisma.voiceSubmission.findUnique({ where: { id } });
  if (!existing) {
    res.status(404).json({ message: "Submission not found" });
    return;
  }

  const scope = typeof req.query.scope === "string" ? req.query.scope : undefined;
  const isSuperAdmin = isSuperAdminUser(user);
  const isOwner = existing.employeeId === user.id;
  const isAssignee = existing.assignedToId === user.id;

  const updateData: Record<string, Date> = {};
  const now = new Date();

  if (scope === "mine" && isOwner) {
    updateData.deletedByEmployeeAt = now;
  } else if (scope === "assigned" && isAssignee) {
    updateData.deletedByAssigneeAt = now;
  } else if (scope === "all" && isSuperAdmin) {
    updateData.deletedByAdminAt = now;
  } else if (isOwner && !isSuperAdmin && !isAssignee) {
    updateData.deletedByEmployeeAt = now;
  } else if (isAssignee && !isSuperAdmin && !isOwner) {
    updateData.deletedByAssigneeAt = now;
  } else if (isSuperAdmin) {
    updateData.deletedByAdminAt = now;
  } else {
    res.status(403).json({ message: "You do not have permission to delete this submission" });
    return;
  }

  // Per-side soft delete: removes only from the requesting user's own view
  await prisma.voiceSubmission.update({
    where: { id },
    data: updateData,
  });

  res.json({ message: "Submission removed from your view", deletedId: id, softDeleted: true });
}
