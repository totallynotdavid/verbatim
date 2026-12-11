import { describe, expect, it } from "vitest";
import type { Question, Review, SegmentView } from "../src/shared/model";
import { pair, recordedLesson } from "./helpers";

describe("interview practice", () => {
  it("lets the tutor tag a question on a span of lines and rate the answer", async () => {
    const { tutor, student } = await pair();
    const { lessonId, lineIds } = await recordedLesson(tutor, student);
    const question = {
      topic: "behavioral",
      difficulty: "easy",
      prompt: "  Tell me about your week. ",
      tags: ["Warm-up"],
    };

    expect(await student.status("/api/questions", "POST", question)).toBe(403);
    const { id: questionId } = await tutor.call<{ id: string }>("/api/questions", "POST", question);
    expect(await student.call<Question[]>("/api/questions")).toEqual([
      expect.objectContaining({ id: questionId, prompt: "Tell me about your week.", usageCount: 0 }),
    ]);

    const span = { questionId, startLineId: lineIds[0], endLineId: lineIds[1] };
    expect(await student.status(`/api/lessons/${lessonId}/segments`, "POST", span)).toBe(403);
    const { id: segmentId } = await tutor.call<{ id: string }>(
      `/api/lessons/${lessonId}/segments`,
      "POST",
      span,
    );
    const overlapping = { questionId, startLineId: lineIds[1], endLineId: lineIds[2] };
    expect(await tutor.status(`/api/lessons/${lessonId}/segments`, "POST", overlapping)).toBe(400);

    expect(await tutor.status(`/api/segments/${segmentId}/rubric`, "PUT", {})).toBe(400);
    await tutor.call(`/api/segments/${segmentId}/rubric`, "PUT", {
      structure: { rating: "strong" },
      vocabulary: { rating: "developing", note: " Vary the verbs. " },
    });

    const { segments } = await student.call<Review & { segments: SegmentView[] }>(`/api/lessons/${lessonId}`);
    expect(segments).toEqual([
      expect.objectContaining({
        id: segmentId,
        startOrder: 0,
        endOrder: 1,
        rubric: expect.objectContaining({
          structure: { rating: "strong" },
          vocabulary: { rating: "developing", note: "Vary the verbs." },
          authorName: "Tina Tutor",
        }),
      }),
    ]);

    // A question a segment cites stays until the segment is untagged.
    expect(await tutor.status(`/api/questions/${questionId}`, "DELETE")).toBe(400);
    expect(await tutor.status(`/api/segments/${segmentId}`, "DELETE")).toBe(204);
    expect(await tutor.status(`/api/questions/${questionId}`, "DELETE")).toBe(204);
  });
});
