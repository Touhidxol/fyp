import Test from "../models/Test.js";
import { generateTestFromAI } from "./ai.service.js";
import Attempt from "../models/Attempt.js";
import { isCompilerConfigured, CompilerError } from "./compiler.service.js";
import { buildVerifiedCodingQuestions } from "./codingGeneration.service.js";
import { CODING_MINUTES_EACH } from "../config/coding.js";
import { httpError } from "../utils/httpError.js";
import { MAX_TESTS_PER_NOTEBOOK, MAX_TESTS_PER_DAY } from "../config/limits.js";

const generating = new Set();

// AI output (snake_case) + verified coding questions → our Test document
const mapGeneratedTest = (g, codingQuestions = []) => {
    const sections = g.sections.map((s) => ({
        title: s.section_name,
        instructions: s.instructions ?? "",
        marks: s.questions.reduce((sum, q) => sum + q.marks, 0),
        questions: s.questions.map((q) => ({
            question: q.question,
            type: q.type ?? "short_answer",
            topic: (q.topic ?? "").trim(),
            marks: q.marks,
            difficulty: q.difficulty,
            options: q.options ?? [],
            correctAnswer: q.answer,
            explanation: q.explanation ?? ""
        }))
    }));

    if (codingQuestions.length > 0) {
        sections.push({
            title: "Coding",
            instructions:
                "Write a program that reads from standard input and prints to standard output. " +
                "Run checks your code on the sample tests; Submit also checks hidden tests.",
            marks: codingQuestions.reduce((sum, q) => sum + q.marks, 0),
            questions: codingQuestions
        });
    }

    return {
        title: g.test_name,
        subject: g.subject ?? "",
        topic: g.topic ?? "",
        instructions: g.instructions ?? [],
        // coding problems need more time than the MCQ-based estimate
        duration:
            typeof g.duration_minutes === "number"
                ? g.duration_minutes + codingQuestions.length * CODING_MINUTES_EACH
                : g.duration_minutes,
        // recompute instead of trusting the LLM's arithmetic
        totalMarks: sections.reduce((sum, s) => sum + s.marks, 0),
        questionCount: sections.reduce((n, s) => n + s.questions.length, 0),
        sections
    };
};

export const createTestForNotebook = async ({ userId, notebookId, query, numQuestions, difficulty, duration, numCoding = 0 }) => {
    const lock = String(userId);
    if (generating.has(lock)) {
        throw httpError(429, "A test is already being generated. Wait for it to finish.");
    }
    generating.add(lock);
    // Fail before spending any Gemini call if coding can't be verified anyway
    if (numCoding > 0 && !isCompilerConfigured()) {
        throw new CompilerError(
            "Coding questions need the code runner, which is not configured on this server",
            { status: 503, code: "not_configured" }
        );
    }

    try {
        await assertWithinLimits(userId, notebookId);

        const generated = await generateTestFromAI({
            notebookId, query, numQuestions, difficulty, duration, numCoding
        });

        let codingQuestions = [];
        if (numCoding > 0) {
            codingQuestions = await buildVerifiedCodingQuestions(
                generated.coding_problems ?? [],
                numCoding
            );

            if (codingQuestions.length === 0) {
                const e = new Error(
                    "None of the generated coding problems passed verification. Please try again."
                );
                e.status = 502;
                throw e;
            }
        }

        return await Test.create({
            userId,
            notebookId,
            query,
            ...mapGeneratedTest(generated, codingQuestions)
        });
    } finally {
        generating.delete(lock);
    }

};

const assertWithinLimits = async (userId, notebookId) => {
    const inNotebook = await Test.countDocuments({ userId, notebookId });
    if (inNotebook >= MAX_TESTS_PER_NOTEBOOK) {
        throw httpError(
            409,
            `A notebook can hold at most ${MAX_TESTS_PER_NOTEBOOK} tests. Delete one to generate another.`
        );
    }

    const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const today = await Test.countDocuments({ userId, createdAt: { $gte: since } });
    if (today >= MAX_TESTS_PER_DAY) {
        throw httpError(
            429,
            `You can generate at most ${MAX_TESTS_PER_DAY} tests per 24 hours. Try again later.`
        );
    }
};

const listFields = "-sections"; // lists don't need every question

export const getNotebookTests = async (notebookId, userId) =>
    await Test.find({ notebookId, userId })
        .select(listFields)
        .sort({ createdAt: -1 });

export const getUserTests = async (userId) =>
    await Test.find({ userId })
        .select(listFields)
        .populate("notebookId", "title")
        .sort({ createdAt: -1 });

export const getTestById = async (testId, userId) =>
    await Test.findOne({ _id: testId, userId });

export const deleteTest = async (testId, userId) => {
    const test = await Test.findOneAndDelete({ _id: testId, userId });
    if (test) await Attempt.deleteMany({ testId, userId });
    return test;
};