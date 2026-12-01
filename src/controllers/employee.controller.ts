import type { Request, Response } from "express";
import { prisma } from "../config/prisma.js";
import { hashPassword } from "../utils/password.js";
import { verifyToken } from "../utils/jwt.js";
import { createNotificationsForUsers } from "./notification.controller.js";
import { emitUserCreated, emitUserUpdated, emitUserDeleted } from "../socket.js";

// Types for Employee operations
type EmployeeInput = {
  name: string;
  email: string;
  password: string;
  phoneNumber?: string;
  roleId?: number;
  designationId?: number;
  status?: string;
};

type UpdateEmployeeInput = {
  name?: string;
  email?: string;
  password?: string;
  phoneNumber?: string;
  roleId?: number;
  designationId?: number;
  status?: string;
};

// Helper to check if user has permission to view employees
const canViewEmployees = async (userId: number): Promise<boolean> => {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { status: true },
  });

  if (!user || user.status === "INACTIVE") return false;

  // All active authenticated workspace members have directory view access for chat, calls, groups, and tasks
  return true;
};

// Helper to check if user has permission to manage (create/update/delete) employees
const canManageEmployees = async (userId: number): Promise<boolean> => {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: { role: { include: { permissions: { include: { permission: true } } } } },
  });

  if (!user) return false;

  // SUPER_ADMIN can always manage employees
  if (user.role.name === "SUPER_ADMIN") return true;

  // Check if role has manage employees permission
  const hasManagePermission = user.role.permissions.some(
    (rp: { permission: { name: string } }) => {
      const pName = (rp.permission.name || "").toLowerCase();
      return (
        pName === "manage_employees" ||
        pName.includes("employee:create") ||
        pName.includes("employee:manage") ||
        pName.includes("employee:write") ||
        pName.includes("employee:edit") ||
        pName.includes("employee:update")
      );
    }
  );

  const roleName = (user.role.name || "").toUpperCase();
  return hasManagePermission || roleName === "SUPER_ADMIN" || roleName === "ADMIN";
};

// Get all employees (with pagination)
export const getAllEmployees = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {
    const authorization = req.headers.authorization;
    const token = authorization?.startsWith("Bearer ")
      ? authorization.slice(7)
      : undefined;

    if (!token) {
      res.status(401).json({ message: "Authentication is required" });
      return;
    }

    const { userId } = verifyToken(token);
    const canView = await canViewEmployees(userId);

    if (!canView) {
      res.status(403).json({
        message: "You do not have permission to view employees"
      });
      return;
    }

    const { page = 1, limit = 20, search, roleId, designationId, status } = req.query;
    const pageNum = Number(page);
    const limitNum = Number(limit);

    const where: Record<string, unknown> = {};

    if (search) {
      where.OR = [
        { name: { contains: String(search) } },
        { email: { contains: String(search) } },
      ];
    }

    if (roleId) {
      where.roleId = Number(roleId);
    }

    if (designationId) {
      where.designationId = Number(designationId);
    }

    if (status) {
      if (status !== "ALL") {
        where.status = String(status);
      }
    } else {
      where.status = "ACTIVE";
    }

    const [employees, total] = await Promise.all([
      prisma.user.findMany({
        where,
        select: {
          id: true,
          name: true,
          email: true,
          phoneNumber: true,
          avatarUrl: true,
          status: true,
          createdAt: true,
          role: { select: { id: true, name: true } },
          designation: { select: { id: true, name: true } },
        },
        skip: (pageNum - 1) * limitNum,
        take: limitNum,
        orderBy: { createdAt: "desc" },
      }),
      prisma.user.count({ where }),
    ]);

    res.json({
      employees,
      total,
      page: pageNum,
      pageSize: limitNum,
      totalPages: Math.ceil(total / limitNum),
    });
  } catch (error) {
    console.error("Get employees error:", error);
    res.status(500).json({ message: "Failed to fetch employees" });
  }
};

// Get single employee by ID
export const getEmployeeById = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {
    const authorization = req.headers.authorization;
    const token = authorization?.startsWith("Bearer ")
      ? authorization.slice(7)
      : undefined;

    if (!token) {
      res.status(401).json({ message: "Authentication is required" });
      return;
    }

    const { userId } = verifyToken(token);
    const canView = await canViewEmployees(userId);

    // EMPLOYEES can view their own profile or view employee details if they have view permission
    const requestedEmployeeId = Number(req.params.id);
    const isSelf = requestedEmployeeId === userId;

    if (!canView && !isSelf) {
      res.status(403).json({
        message: "You do not have permission to view this employee"
      });
      return;
    }

    const employee = await prisma.user.findUnique({
      where: { id: requestedEmployeeId },
      include: {
        role: true,
        designation: true,
        employeeProfile: {
          include: { department: true },
        },
        assignedWorkItems: {
          include: {
            project: { select: { id: true, name: true } },
          },
          take: 5,
        },
        createdProjects: { take: 5 },
      },
    });

    if (!employee) {
      res.status(404).json({ message: "Employee not found" });
      return;
    }

    res.json({ employee });
  } catch (error) {
    console.error("Get employee error:", error);
    res.status(500).json({ message: "Failed to fetch employee" });
  }
};

// Create new employee
export const createEmployee = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {
    const authorization = req.headers.authorization;
    const token = authorization?.startsWith("Bearer ")
      ? authorization.slice(7)
      : undefined;

    if (!token) {
      res.status(401).json({ message: "Authentication is required" });
      return;
    }

    const { userId } = verifyToken(token);
    const canManage = await canManageEmployees(userId);

    if (!canManage) {
      res.status(403).json({
        message: "You do not have permission to create employees"
      });
      return;
    }

    const {
      name,
      email,
      password,
      phoneNumber,
      roleId,
      designationId,
      status = "ACTIVE",
      dob,
      gender,
      address,
      dateOfJoining,
      employmentType = "FULL_TIME",
      employmentStatus = "PERMANENT",
      workLocation = "OFFICE",
      departmentId,
    } = req.body;

    if (
      typeof name !== "string" ||
      typeof email !== "string" ||
      typeof password !== "string" ||
      !name.trim() ||
      !email.trim() ||
      password.length < 8
    ) {
      res.status(400).json({
        message: "Name, email, and a password of at least 8 characters are required",
      });
      return;
    }

    // Check if employee role exists
    const employeeRole = await prisma.role.findUnique({
      where: { name: "EMPLOYEE" },
    });

    if (!employeeRole && !roleId) {
      res.status(400).json({
        message: "EMPLOYEE role not found and no roleId provided"
      });
      return;
    }

    // Use provided roleId or default to EMPLOYEE
    const finalRoleId = roleId || employeeRole?.id;
    const finalRole = await prisma.role.findUnique({
      where: { id: finalRoleId },
      select: { name: true },
    });

    if (finalRole?.name === "SUPER_ADMIN") {
      res.status(403).json({
        message: "The SUPER_ADMIN account can only be provisioned through the bootstrap seed",
      });
      return;
    }

    // Check if user with email already exists
    const existingUser = await prisma.user.findUnique({
      where: { email: email.trim().toLowerCase() },
      include: { employeeProfile: true },
    });

    if (existingUser) {
      if (existingUser.status === "ACTIVE") {
        res.status(409).json({ message: "An active user with this email already exists" });
        return;
      }

      // If user was INACTIVE (deleted/deactivated), start 100% fresh with no previous tasks or projects
      // 1. Reassign any projects, sprints, and work items created by the previous user to the current admin
      await prisma.project.updateMany({
        where: { createdById: existingUser.id },
        data: { createdById: userId },
      });
      await prisma.sprint.updateMany({
        where: { createdById: existingUser.id },
        data: { createdById: userId },
      });
      await prisma.workItem.updateMany({
        where: { createdById: existingUser.id },
        data: { createdById: userId },
      });
      await prisma.employeeProfile.updateMany({
        where: { reportingManagerId: existingUser.id },
        data: { reportingManagerId: null },
      });

      // 2. Attempt complete purge of old user so a brand new user record is created
      let oldUserPurged = false;
      try {
        await prisma.user.delete({
          where: { id: existingUser.id },
        });
        oldUserPurged = true;
      } catch (delError) {
        console.warn("Could not hard-delete inactive user, cleaning old relations manually:", delError);
        // Wipe all old relations so NO earlier task, project, attendance, or leave appears
        await prisma.projectMember.deleteMany({ where: { userId: existingUser.id } });
        await prisma.workItemAssignee.deleteMany({ where: { userId: existingUser.id } });
        await prisma.workItem.updateMany({ where: { assigneeId: existingUser.id }, data: { assigneeId: null } });
        await prisma.workItem.updateMany({ where: { reporterId: existingUser.id }, data: { reporterId: null } });
        await prisma.attendance.deleteMany({ where: { userId: existingUser.id } });
        await prisma.leaveRequest.deleteMany({ where: { userId: existingUser.id } });
        await prisma.leaveBalance.deleteMany({ where: { userId: existingUser.id } });
        await prisma.meetingParticipant.deleteMany({ where: { userId: existingUser.id } });
        await prisma.conversationParticipant.deleteMany({ where: { userId: existingUser.id } });
        await prisma.callParticipant.deleteMany({ where: { userId: existingUser.id } });
        await prisma.notification.deleteMany({ where: { userId: existingUser.id } });
        await prisma.employeeProfile.deleteMany({ where: { userId: existingUser.id } });
      }

      // If old record could not be deleted from table, reactivate with a clean slate
      if (!oldUserPurged) {
        const employee = await prisma.user.update({
          where: { id: existingUser.id },
          data: {
            name: name.trim(),
            passwordHash: await hashPassword(password),
            phoneNumber: phoneNumber ? phoneNumber.trim() : undefined,
            status: (status as "ACTIVE" | "INACTIVE") || "ACTIVE",
            roleId: finalRoleId,
            designationId: designationId || undefined,
            employeeProfile: {
              create: {
                employeeCode: `EMP-${Date.now().toString().slice(-6)}`,
                dob: dob ? new Date(dob) : null,
                gender: gender || null,
                address: address || null,
                dateOfJoining: dateOfJoining ? new Date(dateOfJoining) : new Date(),
                employmentType: employmentType || "FULL_TIME",
                employmentStatus: employmentStatus || "PERMANENT",
                workLocation: workLocation || "OFFICE",
                departmentId: departmentId ? Number(departmentId) : null,
              },
            },
          },
          select: {
            id: true,
            name: true,
            email: true,
            phoneNumber: true,
            avatarUrl: true,
            status: true,
            role: { select: { id: true, name: true } },
            designation: { select: { id: true, name: true } },
            employeeProfile: { include: { department: true } },
            createdAt: true,
          },
        });

        // Non-blocking asynchronous notification dispatch
        prisma.user.findMany({
          where: { status: "ACTIVE" },
          select: { id: true },
        }).then((allActiveUsers) => {
          const notifyUserIds = allActiveUsers.map((u) => u.id).filter((id) => id !== userId);
          if (notifyUserIds.length > 0) {
            createNotificationsForUsers(
              notifyUserIds,
              "EMPLOYEE_CREATED",
              "New Employee Joined",
              `${employee.name} has joined as ${employee.role?.name || "Employee"}.`,
              "/dashboard"
            ).catch((err) => console.error("Non-blocking notification error:", err));
          }
        }).catch((err) => console.error("Error fetching users for notification:", err));

        // Broadcast new employee to all connected clients (messenger directory, tables)
        emitUserCreated({
          id: employee.id,
          name: employee.name,
          email: employee.email,
          phoneNumber: employee.phoneNumber ?? null,
          avatarUrl: employee.avatarUrl ?? null,
          role: employee.role?.name,
          roleId: employee.role?.id,
          designation: employee.designation?.name ?? null,
          designationId: employee.designation?.id ?? null,
          employeeProfile: employee.employeeProfile,
          status: employee.status,
        });

        res.status(201).json({ message: "Employee created successfully", employee });
        return;
      }
      // If oldUserPurged is true, execution continues below to create a completely fresh user!
    }

    const employee = await prisma.user.create({
      data: {
        name: name.trim(),
        email: email.trim().toLowerCase(),
        passwordHash: await hashPassword(password),
        phoneNumber: phoneNumber ? phoneNumber.trim() : undefined,
        status: status as "ACTIVE" | "INACTIVE",
        roleId: finalRoleId,
        designationId: designationId || undefined,
        employeeProfile: {
          create: {
            employeeCode: `EMP-${Date.now().toString().slice(-6)}`,
            dob: dob ? new Date(dob) : null,
            gender: gender || null,
            address: address || null,
            dateOfJoining: dateOfJoining ? new Date(dateOfJoining) : new Date(),
            employmentType: employmentType || "FULL_TIME",
            employmentStatus: employmentStatus || "PERMANENT",
            workLocation: workLocation || "OFFICE",
            departmentId: departmentId ? Number(departmentId) : null,
          },
        },
      },
      select: {
        id: true,
        name: true,
        email: true,
        phoneNumber: true,
        avatarUrl: true,
        status: true,
        role: { select: { id: true, name: true } },
        designation: { select: { id: true, name: true } },
        employeeProfile: { include: { department: true } },
        createdAt: true,
      },
    });

    // Non-blocking asynchronous notification dispatch
    prisma.user.findMany({
      where: { status: "ACTIVE" },
      select: { id: true },
    }).then((allActiveUsers) => {
      const notifyUserIds = allActiveUsers.map((u) => u.id).filter((id) => id !== userId);
      if (notifyUserIds.length > 0) {
        createNotificationsForUsers(
          notifyUserIds,
          "EMPLOYEE_CREATED",
          "New Employee Joined",
          `${employee.name} has joined as ${employee.role?.name || "Employee"}.`,
          "/dashboard"
        ).catch((err) => console.error("Non-blocking notification error:", err));
      }
    }).catch((err) => console.error("Error fetching users for notification:", err));

    // Broadcast new employee to all connected clients (messenger directory, tables)
    emitUserCreated({
      id: employee.id,
      name: employee.name,
      email: employee.email,
      phoneNumber: employee.phoneNumber ?? null,
      avatarUrl: employee.avatarUrl ?? null,
      role: employee.role?.name,
      roleId: employee.role?.id,
      designation: employee.designation?.name ?? null,
      designationId: employee.designation?.id ?? null,
      employeeProfile: employee.employeeProfile,
      status: employee.status,
    });

    res.status(201).json({ message: "Employee created", employee });
  } catch (error) {
    console.error("Create employee error:", error);
    res.status(500).json({ message: "Failed to create employee" });
  }
};

// Update employee
export const updateEmployee = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {
    const authorization = req.headers.authorization;
    const token = authorization?.startsWith("Bearer ")
      ? authorization.slice(7)
      : undefined;

    if (!token) {
      res.status(401).json({ message: "Authentication is required" });
      return;
    }

    const { userId } = verifyToken(token);
    const requestedEmployeeId = Number(req.params.id);

    // Check if user can manage employees or is updating self
    const canManage = await canManageEmployees(userId);
    const isSelf = requestedEmployeeId === userId;

    if (!canManage && !isSelf) {
      res.status(403).json({
        message: "You do not have permission to update this employee"
      });
      return;
    }

    const {
      name,
      email,
      password,
      phoneNumber,
      roleId,
      designationId,
      designation,
      status,
      employeeCode,
      dob,
      gender,
      address,
      dateOfJoining,
      employmentType,
      employmentStatus,
      workLocation,
      departmentId,
    } = req.body;

    const targetEmployee = await prisma.user.findUnique({
      where: { id: requestedEmployeeId },
      select: { roleId: true, role: { select: { name: true } } },
    });

    if (!targetEmployee) {
      res.status(404).json({ message: "Employee not found" });
      return;
    }

    const isSuperAdmin = targetEmployee.role.name === "SUPER_ADMIN";
    if (isSuperAdmin && status === "INACTIVE") {
      res.status(403).json({ message: "The SUPER_ADMIN account cannot be deactivated" });
      return;
    }

    if (canManage && roleId) {
      const requestedRole = await prisma.role.findUnique({
        where: { id: Number(roleId) },
        select: { name: true },
      });
      if (!requestedRole) {
        res.status(400).json({ message: "The selected role does not exist" });
        return;
      }
      if (requestedRole?.name === "SUPER_ADMIN" && !isSuperAdmin) {
        res.status(403).json({
          message: "The SUPER_ADMIN role can only be assigned through the bootstrap seed",
        });
        return;
      }
      if (isSuperAdmin && Number(roleId) !== targetEmployee.roleId) {
        res.status(403).json({ message: "The SUPER_ADMIN role cannot be changed" });
        return;
      }
    }

    const userUpdateData: Record<string, unknown> = {};
    if (name) userUpdateData.name = name.trim();
    if (email) userUpdateData.email = email.trim().toLowerCase();
    if (phoneNumber !== undefined) userUpdateData.phoneNumber = phoneNumber ? phoneNumber.trim() : null;
    if (password) userUpdateData.passwordHash = await hashPassword(password);

    if (canManage) {
      if (roleId) userUpdateData.roleId = Number(roleId);
      if (status) userUpdateData.status = status;
    }

    if (canManage || isSelf) {
      if (typeof designation === "string") {
        const trimmed = designation.trim();
        if (trimmed) {
          let desigRecord = await prisma.designation.findFirst({ where: { name: trimmed } });
          if (!desigRecord) {
            desigRecord = await prisma.designation.create({ data: { name: trimmed } });
          }
          userUpdateData.designationId = desigRecord.id;
        } else {
          userUpdateData.designationId = null;
        }
      } else if (designationId !== undefined) {
        userUpdateData.designationId = designationId ? Number(designationId) : null;
      }
    }

    // Upsert EmployeeProfile
    const profileFieldsProvided = [
      employeeCode,
      dob,
      gender,
      address,
      dateOfJoining,
      employmentType,
      employmentStatus,
      workLocation,
      departmentId,
    ].some((f) => f !== undefined);

    if (profileFieldsProvided || canManage || isSelf) {
      await prisma.employeeProfile.upsert({
        where: { userId: requestedEmployeeId },
        update: {
          ...(employeeCode && { employeeCode }),
          ...(dob && { dob: new Date(dob) }),
          ...(gender !== undefined && { gender }),
          ...(address !== undefined && { address }),
          ...(dateOfJoining && { dateOfJoining: new Date(dateOfJoining) }),
          ...(employmentType && { employmentType }),
          ...(employmentStatus && { employmentStatus }),
          ...(workLocation && { workLocation }),
          ...(departmentId !== undefined && { departmentId: departmentId ? Number(departmentId) : null }),
        },
        create: {
          userId: requestedEmployeeId,
          employeeCode: employeeCode || `EMP-${requestedEmployeeId}`,
          dob: dob ? new Date(dob) : null,
          gender: gender || null,
          address: address || null,
          dateOfJoining: dateOfJoining ? new Date(dateOfJoining) : new Date(),
          employmentType: employmentType || "FULL_TIME",
          employmentStatus: employmentStatus || "PERMANENT",
          workLocation: workLocation || "OFFICE",
          departmentId: departmentId ? Number(departmentId) : null,
        },
      });
    }

    const employee = await prisma.user.update({
      where: { id: requestedEmployeeId },
      data: userUpdateData,
      select: {
        id: true,
        name: true,
        email: true,
        phoneNumber: true,
        avatarUrl: true,
        status: true,
        roleId: true,
        designationId: true,
        updatedAt: true,
        role: { select: { id: true, name: true } },
        designation: { select: { id: true, name: true } },
        employeeProfile: { include: { department: true } },
      },
    });

    emitUserUpdated({
      id: employee.id,
      name: employee.name,
      email: employee.email,
      phoneNumber: employee.phoneNumber ?? null,
      avatarUrl: employee.avatarUrl ?? null,
      role: employee.role?.name,
      roleId: employee.roleId,
      designation: employee.designation?.name ?? null,
      designationId: employee.designationId ?? null,
      employeeProfile: employee.employeeProfile,
    });

    res.json({ message: "Employee updated", employee });
  } catch (error) {
    console.error("Update employee error:", error);
    res.status(500).json({ message: "Failed to update employee" });
  }
};

// Delete employee (permanently delete if inactive or requested, otherwise soft delete / deactivate)
export const deleteEmployee = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {
    const authorization = req.headers.authorization;
    const token = authorization?.startsWith("Bearer ")
      ? authorization.slice(7)
      : undefined;

    if (!token) {
      res.status(401).json({ message: "Authentication is required" });
      return;
    }

    const { userId } = verifyToken(token);
    const requestedEmployeeId = Number(req.params.id);
    const canManage = await canManageEmployees(userId);

    // Users cannot delete themselves
    const isSelf = requestedEmployeeId === userId;

    if (!canManage || isSelf) {
      res.status(403).json({
        message: isSelf
          ? "You cannot delete your own account"
          : "You do not have permission to delete this employee"
      });
      return;
    }

    const employeeToDelete = await prisma.user.findUnique({
      where: { id: requestedEmployeeId },
      select: {
        id: true,
        name: true,
        email: true,
        status: true,
        role: { select: { name: true } },
      },
    });

    if (!employeeToDelete) {
      res.status(404).json({ message: "Employee not found" });
      return;
    }

    if (employeeToDelete.role.name === "SUPER_ADMIN") {
      res.status(403).json({ message: "The SUPER_ADMIN account cannot be deleted or deactivated" });
      return;
    }

    const isPermanent =
      req.query.permanent === "true" ||
      req.body?.permanent === true ||
      employeeToDelete.status === "INACTIVE";

    if (isPermanent) {
      // Execute transactional full foreign-key cleanup and permanent database deletion
      await prisma.$transaction(async (tx) => {
        // 1. Reassign creations to acting admin so history isn't lost
        await tx.project.updateMany({
          where: { createdById: requestedEmployeeId },
          data: { createdById: userId },
        });
        await tx.sprint.updateMany({
          where: { createdById: requestedEmployeeId },
          data: { createdById: userId },
        });
        await tx.workItem.updateMany({
          where: { createdById: requestedEmployeeId },
          data: { createdById: userId },
        });

        // 2. Unassign tasks and memberships
        await tx.workItemAssignee.deleteMany({
          where: { userId: requestedEmployeeId },
        });
        await tx.workItem.updateMany({
          where: { assigneeId: requestedEmployeeId },
          data: { assigneeId: null },
        });
        await tx.workItem.updateMany({
          where: { reporterId: requestedEmployeeId },
          data: { reporterId: null },
        });
        await tx.projectMember.deleteMany({
          where: { userId: requestedEmployeeId },
        });

        // 3. Comments and work item activity logs
        await tx.comment.updateMany({
          where: { deletedById: requestedEmployeeId },
          data: { deletedById: null },
        });
        await tx.comment.deleteMany({
          where: { userId: requestedEmployeeId },
        });
        await tx.workItemActivity.deleteMany({
          where: { userId: requestedEmployeeId },
        });

        // 4. Reporting manager references in EmployeeProfile
        await tx.employeeProfile.updateMany({
          where: { reportingManagerId: requestedEmployeeId },
          data: { reportingManagerId: null },
        });
        await tx.employeeProfile.deleteMany({
          where: { userId: requestedEmployeeId },
        });

        // 5. Attendance & Leaves
        await tx.attendance.deleteMany({
          where: { userId: requestedEmployeeId },
        });
        await tx.leaveBalance.deleteMany({
          where: { userId: requestedEmployeeId },
        });
        await tx.leaveRequest.updateMany({
          where: { approvedById: requestedEmployeeId },
          data: { approvedById: null },
        });
        await tx.leaveRequest.deleteMany({
          where: { userId: requestedEmployeeId },
        });

        // 6. Meetings & Calls
        await tx.meeting.updateMany({
          where: { organizerId: requestedEmployeeId },
          data: { organizerId: userId },
        });
        await tx.meetingParticipant.deleteMany({
          where: { userId: requestedEmployeeId },
        });
        await tx.callParticipant.deleteMany({
          where: { userId: requestedEmployeeId },
        });
        await tx.callSession.deleteMany({
          where: { hostId: requestedEmployeeId },
        });

        // 7. Conversations & Messages
        await tx.conversation.updateMany({
          where: { createdById: requestedEmployeeId },
          data: { createdById: userId },
        });
        await tx.conversationParticipant.deleteMany({
          where: { userId: requestedEmployeeId },
        });
        const userMsgIds = (
          await tx.message.findMany({
            where: { senderId: requestedEmployeeId },
            select: { id: true },
          })
        ).map((m) => m.id);
        if (userMsgIds.length > 0) {
          await tx.message.updateMany({
            where: { replyToId: { in: userMsgIds } },
            data: { replyToId: null },
          });
          await tx.message.deleteMany({
            where: { id: { in: userMsgIds } },
          });
        }

        // 8. Holidays, Notifications & Daily Summaries
        await tx.companyHoliday.updateMany({
          where: { createdById: requestedEmployeeId },
          data: { createdById: userId },
        });
        await tx.notification.deleteMany({
          where: { userId: requestedEmployeeId },
        });
        await tx.groupDailySummary.deleteMany({
          where: { userId: requestedEmployeeId },
        });

        // 9. Permanently delete the user record
        await tx.user.delete({
          where: { id: requestedEmployeeId },
        });
      });

      emitUserDeleted({ id: requestedEmployeeId, permanent: true });

      res.json({
        message: "Employee permanently deleted from database",
        isPermanent: true,
        deletedId: requestedEmployeeId,
      });
      return;
    }

    // Otherwise soft delete (deactivate)
    // Reassign created items to acting admin so system integrity is kept
    await prisma.project.updateMany({
      where: { createdById: requestedEmployeeId },
      data: { createdById: userId },
    });
    await prisma.sprint.updateMany({
      where: { createdById: requestedEmployeeId },
      data: { createdById: userId },
    });
    await prisma.workItem.updateMany({
      where: { createdById: requestedEmployeeId },
      data: { createdById: userId },
    });
    await prisma.employeeProfile.updateMany({
      where: { reportingManagerId: requestedEmployeeId },
      data: { reportingManagerId: null },
    });

    // Unassign tasks and project memberships immediately
    await prisma.projectMember.deleteMany({ where: { userId: requestedEmployeeId } });
    await prisma.workItemAssignee.deleteMany({ where: { userId: requestedEmployeeId } });
    await prisma.workItem.updateMany({ where: { assigneeId: requestedEmployeeId }, data: { assigneeId: null } });
    await prisma.workItem.updateMany({ where: { reporterId: requestedEmployeeId }, data: { reporterId: null } });

    const deactivatedEmployee = await prisma.user.update({
      where: { id: requestedEmployeeId },
      data: { status: "INACTIVE" },
      select: {
        id: true,
        name: true,
        email: true,
        status: true,
        updatedAt: true,
      },
    });

    emitUserUpdated({
      id: deactivatedEmployee.id,
      name: deactivatedEmployee.name,
      email: deactivatedEmployee.email,
      status: deactivatedEmployee.status,
    });

    res.json({
      message: "Employee deactivated successfully",
      isPermanent: false,
      employee: deactivatedEmployee,
    });
  } catch (error) {
    console.error("Delete employee error:", error);
    res.status(500).json({ message: "Failed to delete employee" });
  }
};

// Get roles and designations for filters
export const getRolesAndDesignations = async (
  req: Request,
  res: Response
): Promise<void> => {
  try {
    const authorization = req.headers.authorization;
    const token = authorization?.startsWith("Bearer ")
      ? authorization.slice(7)
      : undefined;

    if (!token) {
      res.status(401).json({ message: "Authentication is required" });
      return;
    }

    const { userId } = verifyToken(token);
    const canView = await canViewEmployees(userId);

    if (!canView) {
      res.status(403).json({
        message: "You do not have permission to view roles and designations"
      });
      return;
    }

    const [roles, designations] = await Promise.all([
      prisma.role.findMany({
        select: { id: true, name: true },
        orderBy: { name: "asc" },
      }),
      prisma.designation.findMany({
        select: { id: true, name: true },
        where: { status: true },
        orderBy: { name: "asc" },
      }),
    ]);

    res.json({ roles, designations });
  } catch (error) {
    console.error("Get roles/designations error:", error);
    res.status(500).json({ message: "Failed to fetch roles and designations" });
  }
};
