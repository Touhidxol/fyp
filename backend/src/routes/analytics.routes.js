import express from "express";
import { topics } from "../controllers/analytics.controller.js";

const router = express.Router();
router.get("/topics", topics);
export default router;