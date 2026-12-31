# Task reports

Finish with a short report for each task: the child thread as `@thread:<id>` (except in the review row below), the kind, and then:

- for an implementation: the branch, the commits, both reviewed and accepted SHAs if different, any history policy conflicts, the checks you ran and their results, how many fix passes it took, whether an independent review ran and what came of it, and anything the user should look at
- for an investigation: the answers, the evidence they rest on, the recommendation, what remains unknown, and the path to `report.md`

Only for a successful implementation with `land=none` that passed all required reviews, put this directive once directly below that task’s heading, before the summary, on its own line without backticks in the supervisor’s chat report. It shows the child link, short reviewed SHA and **View changes**. Don’t repeat the link or reviewed SHA in the chat report. Describe the final commit and list any earlier commits as usual. Keep the child link and all commit IDs in tracker updates. Replace the placeholders with the implementer’s thread ID, the verified task base SHA used for review (after any rebase) and the final reviewed HEAD (both full lowercase SHAs). Never put it in tracker updates, investigations, blocked reports or `ff` or `pr` reports.

```text
::delegate-changes{child="<thread-id>" base="<task-base-sha>" head="<reviewed-sha>"}
```
