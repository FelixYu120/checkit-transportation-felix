# Product preferences

- Edit team roles inside the member profile dialog, with Save beside Resend invite. Keep role dropdowns and save controls off team cards.

- Teams uses one invite form that accepts multiple emails by default, with no Bulk invite mode. Keep role descriptions out of the dialog. Use the shared app typography and consistent control spacing. Missing team-control backend functions must fail closed with a clear setup state.

- Institution admins may assign campuses/buildings (areas/corridors in Transportation) only within their institution and their own grants. Groups such as Library, Transportation and Facilities organize people and never grant access. Keep invite quotas shared across instances and bulk/single/resend paths.

- Backup notifications belong to each product's own notification bell. Transportation backup-bell integration is on hold; never route its alerts into Occupancy.

- On November 8, 2026, the user put previous-week traffic comparisons on hold. Do not implement them as part of other work. When the user next asks for software or feature suggestions, remind them that this comparison was deferred and can be revisited.

- Keep account-removal UI concise: use “Remove”, a short name-confirmation prompt, and no “permanent/permanently” wording or pending-removal label. Do not add explanatory product copy unless the user requests it.

- Account access follows email → signup → login using the chosen credentials, including after removal and re-invitation. Signup is invitation-only. Removed identities must not be silently restored by Invite. Signup and password reset return to login rather than automatically entering the portal.
- Make and test changes locally. Push to GitHub only when Jonathan explicitly asks. Felix manages Vercel publication for both platforms; do not publish to Vercel unless the user explicitly requests it again.
