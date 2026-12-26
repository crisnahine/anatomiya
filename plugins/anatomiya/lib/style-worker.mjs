/**
 * The fork shell of the end-of-turn style check: takes one job, answers it once
 * and ends. What the answer is belongs to `session-judge.mjs`, which tests
 * cross in-process. Any failure is an answer of nothing, since the stop it
 * works for goes on without one (A131).
 */
import { judgeSession } from "./session-judge.mjs";

process.once("message", async (job) => {
  const answer = await judgeSession(job).catch(() => null);
  process.send(answer, () => process.disconnect());
});
