# Closing the old pull requests

Checked 3 December 2026 against `main` at `3707bdb`.

PR #80 merged the stack with a merge commit. GitHub marked #30 as merged, because it targeted `main`. The other 49 (#31–#79) target each other's branches, so GitHub still shows them as open. The head commit of each one is an ancestor of `main`, so **nothing in them is missing and none of them may be merged again**.

## Check again before closing anything

```bash
git fetch origin
gh pr list --state open --limit 100 --json number,headRefOid --jq '.[] | "\(.number) \(.headRefOid)"' |
while read number sha; do
  git merge-base --is-ancestor "$sha" origin/main && echo "#$number already in main" || echo "#$number NOT in main: keep open"
done
```

Close only the numbers from 31 to 79 that print `already in main`. A PR that received a new commit prints `NOT in main`; leave it open and review it.

## Steps, after the owner agrees

1. Close from the newest (#79) to the oldest (#31), so that no PR loses its base while it is still open. Use `gh pr close <number> --comment "Already in main through #80 (3707bdb). Closed without merging again."` and do not add `--delete-branch`.
2. Keep all branches for now. They cost nothing, and commits and reviews link to them.
3. When the owner wants fewer branches, delete only those that the check above proves to be in `main`. The PR page can restore a deleted branch.

Closing a PR changes no code and can be undone with `gh pr reopen`. Most of these PRs belong to the repository owner, so nobody closes them without the owner's agreement.
