# Teams directory and unsaved definitions

System Admin profiles are hidden from the Teams directory for all viewers.
Filtering occurs before avatar enrichment and defensively before directory
search/grouping/counts. Pending cleanup records cannot reintroduce hidden
profiles. The signed-in account’s role and assigned institution remain separate
session context, preserving management authority and default invite scope.
No backend role, assignment, profile or row policy changes are part of this update.

Manage roles and Manage groups compare draft names, permission sets and location
scopes with the last opened/saved definition. X, Escape and backdrop dismissal
prompt with Save and exit, Discard and exit, and Keep editing when fields differ.
Reverted edits and unchanged definitions close directly. Failed validation or
writes retain the draft and show the error in the confirmation. A successful
save resets the baseline; mutation locks prevent closing or duplicate writes.

The devices.operate label is now Manage sensor setup. This is the existing
permission covering device enrollment/credentials and firmware operations;
only the display label changed.

Validation: Occupancy passes 582 frontend tests; Transportation passes 642 with
one existing skip. Both production builds and changed JavaScript lint pass.
Tests cover hidden profiles and filters, retained account context, all three
close gestures, discard, cancel, save failures, save-and-exit, mutation locks,
new invalid drafts, and permission/location edits. Frontend changes remain local;
no GitHub push or Vercel publication was performed. No browser visual walkthrough
was available in this session.


## Presentation follow-up

Teams header actions now use softer fills, subtle borders and readable labels.
Member details include an always-visible Groups row separate from editable
access controls. It shows authoritative saved memberships, updates after a save,
and distinguishes no assigned groups from unavailable membership data.

Both All locations directories use matching bounded card columns and equal row
heights. Empty columns remain available so a lone result cannot stretch across
the page. Institute names and area previews remain available through native
hover titles when their compact display is truncated. The grid adapts to narrow
screens, and the page itself remains full width.
