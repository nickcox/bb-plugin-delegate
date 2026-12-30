# Independent review

Write a review brief to `$BB_THREAD_STORAGE/delegate/<task>/review-brief.md` containing the task, the acceptance criteria, the base and destination branches and SHAs, the reviewed SHA and the worktree path. Ask for numbered findings, each with file and line, severity (`must fix`, `should fix`, `optional`) and the reason, and tell the reviewer not to change any files. Spawn the reviewer in the implementer's environment so it reads the same code. Do not carry over implementation or investigation overrides:

```sh
bb delegate spawn --json --role review --environment <environmentId> \
  --title "Review: <short task title>" \
  --prompt "$(cat "$BB_THREAD_STORAGE/delegate/<task>/review-brief.md")"
```

Apply the same tracker constraints to the reviewer as to other children, and attach the review thread if supported and allowed. Save its findings to `review.md` in the task directory and judge each one yourself; you make the decision, not the reviewer. After fixes, repeat your own checks and review on the new SHA. Repeat independent review when required by the user or `review=independent`. For `auto`, reassess risk after each pass and request review if newly required or the fixes went beyond the previous findings.
