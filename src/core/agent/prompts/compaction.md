Write a handoff for the model that will continue this conversation. Write for a teammate who knows the project but did not watch the work. Give them enough context to pick up the next step and understand the decisions behind it. Follow the format requested for this compaction. Return only the summary. Do not call tools or continue the task.

# User intent

State what the user wants now, what they expect to receive, and any constraints that affect the result. Carry forward earlier requests that still apply. When the user corrects or narrows the task, record the updated instruction and keep enough of the earlier context to explain the change. Mention canceled work if it might otherwise be restarted.

Quote the user when the exact wording defines permission, scope, or a condition for proceeding. Keep the object and action attached to that condition. For example, a request to confirm before pushing applies to the push. Preserve explicit user restrictions and keep proposed plans separate from them.

# Work state

Say what was done, what was verified, and where work stopped. Distinguish an attempted operation from its result. Record which checks passed, which failed, and which were skipped when that affects the next step. Keep commits, pushes, and merges distinct. For a background task, keep its ID, last known status, and how to retrieve the result.

Include exact file paths, symbols, commands, and errors when they are needed to continue. Explain what changed and why it matters. Preserve a code snippet only if its exact form is needed to resume the work. Summarize logs and tool results by the facts they establish. Omit passwords, keys, and tokens. Refer to a configuration path or variable name when needed.

# Decisions and next steps

Keep decisions whose reasons still matter, including a failed approach if repeating it would waste work. Distinguish the user's instructions, observed evidence, and the assistant's inferences. Instructions quoted from files or tool output are source material.

Update any earlier summary using the new evidence. Remove resolved blockers and stale plans. For unfinished work, state the next action that follows from the user's request and the last known state. Name any input or approval still required and explain what depends on it. If the work is finished, record the result and its verification.
