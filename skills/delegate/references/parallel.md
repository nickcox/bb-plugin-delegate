# Parallel work

Run tasks at the same time only when all of these hold:

- they change separate files or modules
- none depends on a design decision that has not been made yet, or on another task's result
- each can be reviewed and accepted on its own

Start independent worktrees from the same recorded base SHA. Run tasks that cannot run in parallel in order. Start dependent work only from the accepted prerequisite SHA. Starting from a prerequisite does not authorise changing its branch.

Start the next task when a child finishes. Investigations change nothing, so they are the safest to run side by side, for example to compare two approaches.

Children that finish together wait for your review, so prefer starting the task you can review soonest. bb also limits how many threads run on a machine; a child over that limit waits to start, which is not a failure.
