# Documentation changes

Document is an implementation. Throughout this skill and the tracker adapters, every instruction for implementations and implementers applies to Document, including worktree checks, commits, reviews, fixes, landing, recovery and reporting. Record `document` as the kind and child role. Use only its own profile overrides, never the Implement profile.

If code or configuration changes are necessary, stop and ask the user if they explicitly chose Document or did not authorise those changes. If Auto chose Document but the request already authorises those changes, brief a new Implement child with its own profile and appropriate checks. Never assign them to the Document child.

For Document, tell the child to change only documentation and to stop and report if code or configuration changes are necessary. Name the audience and sources to verify. Require clear wording, consistent project terminology, accurate claims and examples, and no repetition. Include these criteria in the independent review brief and check them yourself against the source. Check links, anchors and formatting where relevant, and run the documentation build when appropriate. Follow required repository checks but do not request unrelated executable tests by default.

In your review, check that the actual diff changes only documentation. Check the content and effect of each change, not file extensions. Reject any out-of-scope changes and apply the scope rules above.
