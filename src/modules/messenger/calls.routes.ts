import { Router } from "express";
import {
  getCallHistory,
  initiateCall,
  updateCallStatus,
  deleteCallLog,
  clearAllCallLogs,
  inviteParticipant,
  getCallLiveKitToken,
} from "./calls.controller.js";

const router = Router();

router.get("/", getCallHistory);
router.get("/:id/token", getCallLiveKitToken);
router.post("/", initiateCall);
router.delete("/", clearAllCallLogs);
router.post("/:id/invite", inviteParticipant);
router.put("/:id", updateCallStatus);
router.delete("/:id", deleteCallLog);

export default router;

