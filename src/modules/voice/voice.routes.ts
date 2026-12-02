import { Router } from "express";
import {
  getVoiceMeta,
  listVoiceCategories,
  createVoiceCategory,
  updateVoiceCategory,
  deleteVoiceCategory,
  listVoiceSubmissions,
  createVoiceSubmission,
  getVoiceSubmissionDetail,
  updateVoiceSubmission,
  deleteVoiceSubmission,
  addVoiceMessage,
  getVoiceReports,
} from "./voice.controller.js";

const router = Router();

router.get("/meta", getVoiceMeta);
router.get("/categories", listVoiceCategories);
router.post("/categories", createVoiceCategory);
router.put("/categories/:id", updateVoiceCategory);
router.delete("/categories/:id", deleteVoiceCategory);

router.get("/submissions", listVoiceSubmissions);
router.post("/submissions", createVoiceSubmission);
router.get("/submissions/:id", getVoiceSubmissionDetail);
router.patch("/submissions/:id", updateVoiceSubmission);
router.delete("/submissions/:id", deleteVoiceSubmission);
router.post("/submissions/:id/messages", addVoiceMessage);

router.get("/reports", getVoiceReports);

export default router;
