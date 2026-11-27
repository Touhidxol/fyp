import mongoose from "mongoose";
import { getTopicStats } from "../services/analytics.service.js";

export const topics = async (req, res) => {
    const { notebookId } = req.query;
    if (notebookId && !mongoose.isValidObjectId(notebookId)) {
        return res.status(404).json({ success: false, message: "Notebook not found" });
    }
    try {
        res.json({ success: true, topics: await getTopicStats(req.user.id, notebookId) });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
};