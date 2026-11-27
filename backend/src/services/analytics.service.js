import Attempt from "../models/Attempt.js";
import Test from "../models/Test.js";

const MIN_QUESTIONS = 3;  // below this, a topic is too small to call weak
const WEAK_BELOW = 60;    // accuracy percent

export const getTopicStats = async (userId, notebookId) => {
    const filter = { userId, status: "submitted" };
    if (notebookId) filter.notebookId = notebookId;

    const attempts = await Attempt.find(filter).select("testId answers");
    const testIds = [...new Set(attempts.map((a) => String(a.testId)))];
    const tests = await Test.find({ _id: { $in: testIds } }).select("sections");
    const byTest = new Map(tests.map((t) => [String(t._id), t]));

    const stats = new Map(); // lowercased label -> totals

    for (const attempt of attempts) {
        const test = byTest.get(String(attempt.testId));
        if (!test) continue;

        for (const ans of attempt.answers) {
            // Unjudged answers (runner outage) must not count against the student
            if (ans.gradedBy === "none") continue;

            const q = test.sections[ans.sectionIndex]?.questions[ans.questionIndex];
            if (!q) continue;

            const label = q.topic?.trim() || "Uncategorised";
            const key = label.toLowerCase();
            const s = stats.get(key) ?? {
                topic: label, questions: 0, correct: 0, earned: 0, possible: 0
            };
            s.questions += 1;
            s.correct += ans.isCorrect ? 1 : 0;
            s.earned += ans.marksAwarded;
            s.possible += q.marks;
            stats.set(key, s);
        }
    }

    return [...stats.values()]
        .map((s) => {
            const accuracy = s.possible
                ? Math.round((s.earned / s.possible) * 1000) / 10
                : 0;
            return {
                ...s,
                earned: Math.round(s.earned * 100) / 100,
                accuracy,
                weak:
                    s.topic !== "Uncategorised" &&
                    s.questions >= MIN_QUESTIONS &&
                    accuracy < WEAK_BELOW
            };
        })
        // weakest first, "Uncategorised" always last
        .sort(
            (a, b) =>
                (a.topic === "Uncategorised") - (b.topic === "Uncategorised") ||
                a.accuracy - b.accuracy
        );
};