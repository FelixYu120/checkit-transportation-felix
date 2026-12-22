# Product preferences

- Teams has two protected admin levels: System Admin (CheckIt-only global access) and institution Admin. Members use reusable institution-defined custom roles; per-person location scope is independent. Groups are institution-managed location-access presets. Group selection allows at most one group for new invitations and membership edits. Existing multi-group assignments keep their saved access until explicitly replaced or cleared; members without groups use explicitly assigned individual access. Leaving the last group revokes its location access until a new group or direct scope is assigned. Existing labels stay unconfigured until an administrator sets their scope. Group filters use only groups assigned to currently matching directory members; never seed hardcoded group names. Occupancy uses campuses/buildings and Traffic uses areas/lanes in the UI. Never promote existing members automatically.

- Role/group managers show the existing institution catalog before any creation fields. Use an explicit Add role/Add group action to open a new definition; removal remains available after choosing an existing item.

- Edit team roles inside the member profile dialog, with Save beside Resend invite. Keep role dropdowns and save controls off team cards.

- Teams uses one invite form that accepts multiple emails by default, with no Bulk invite mode. Keep role descriptions out of the dialog. Use the shared app typography and consistent control spacing. Missing team-control backend functions must fail closed with a clear setup state.

- Regular Admins can create/edit and assign reusable custom roles within their own institution and location limits. Show one Manage roles permission covering both custom-role assignment and definition editing, and one Manage groups permission covering group definitions and membership. Keep the internal assignment/editing checks; a combined checkbox grants or removes both bits together. Preserve existing partial roles until an administrator explicitly changes them, and never let a partial delegate grant the combined permission. Delegates cannot change their own authority, protected admin levels, stronger members/roles, or members outside their institution and location limits. Shared roles affecting wider members or live invite plans are protected. Only CheckIt/System Admins choose Admin/System Admin levels, change direct member scopes, or remove members. Institution Admins can manage group definitions and membership within their own authority; shared group edits cannot change their own access or affect stronger or wider members. Invitations from regular Admins remain fixed Admin with server-inherited scope. Group locations determine member access; keep shared invite quotas. Show named location scopes separately from groups, with searchable selection and a selected count. Keep scope editing collapsed in member profiles until requested.

- Use “Locations” in the directory heading, counts, search, states, and back-arrow tooltip/accessibility label on both platforms. Do not show Occupancy or Transportation tags on cards. Internal institute IDs, routes and permissions stay unchanged.

- All institutes is a full-width page beneath the header, without sidebar/map panels or a centered content-width cap. Institute cards use a consistent bounded width and height on both platforms; a single result must not expand to fill the page. Keep the grid responsive on narrow screens.

- Enrich institute cards with an institute icon, available counts and a few permitted area names. Keep decorative arrows, open-action text, explanatory paragraphs, and Refresh out. Keep the sidebar back arrow above search, with the collapse control above search and aligned to its right edge. Use larger institute cards. Keep the sidebar controls and search outside the scrolling location list so the collapse icon remains anchored while scrolling.

- Keep one Analytics tab. Analytics navigation shows only the selected institute. CheckIt admins switch institutes using a subtle icon-only back arrow inside Analytics (keep its accessible label and tooltip); institute names have no background highlight; do not add a separate Institutes header tab.

- Selecting a dashboard area must use client navigation and keep the sidebar/map mounted; do not reload or clear the institute directory on route changes. The Institutes overview is visible and accessible only to CheckIt admins.

- Cross-institute portal access is reserved for `checkit_admin`. Other roles, including institute admins and CheckIt field operators, stay within their assigned institute.

- Backup notifications belong to each product's own notification bell. Transportation backup-bell integration is on hold; never route its alerts into Occupancy.

- On November 8, 2026, the user put previous-week traffic comparisons on hold. Do not implement them as part of other work. When the user next asks for software or feature suggestions, remind them that this comparison was deferred and can be revisited.

- Keep account-removal UI concise: use “Remove”, a short name-confirmation prompt, and no “permanent/permanently” wording or pending-removal label. Do not add explanatory product copy unless the user requests it.

- Account access follows email → signup → login using the chosen credentials, including after removal and re-invitation. Signup is invitation-only. Removed identities must not be silently restored by Invite. Signup and password reset return to login rather than automatically entering the portal.
- Make and test changes locally. Push to GitHub only when Jonathan explicitly asks. Felix manages Vercel publication for both platforms; do not publish to Vercel unless the user explicitly requests it again.

- Dashboard content uses one page-level spinner and is revealed together after its data requests settle. Keep panels mounted so requests run concurrently and keep the sidebar/map mounted during navigation. Teams dialogs dismiss on a click outside, with dismissal blocked while a save/delete/invite is in flight.

- Hide System Admin profiles from the Teams directory for every viewer, including System Admins. Exclude them from member counts, search and directory group filters; retain the signed-in user’s role and institution context separately. This is a directory presentation rule, not a change to their permissions.
- Closing Manage roles or Manage groups with unsaved definition changes (X, Escape or backdrop) must offer Save and exit, Discard and exit, or Keep editing. Failed saves preserve the draft and confirmation; closing remains blocked during a mutation. Use “Manage sensor setup” as the label for devices.operate.

- Manage groups (team.groups.manage) delegates group definitions and membership within the actor’s institution, location limits and authority. It does not grant role editing, invitations, protected-admin controls, direct scope changes, self-access changes or account removal. Existing custom roles receive no new permissions automatically. Mark actual unconfigured groups as “locations not set” and missing catalog entries as “group unavailable”; never infer access or seed groups from names. Keep page content, searches and drafts stable when switching browser tabs or windows; do not reload directories or catalogs on focus or visibility changes. Keep background session/access verification and live sensor updates. Use Organizations in the system admin UI; internal institute routes and schema names stay unchanged.

- Keep Teams management actions visually quiet with subtle fills/borders and readable labels. Keep the Invite button green. Member profile popups show their current assigned groups as read-only information, separately from the permission-controlled group editor.

- Canceling a member-removal confirmation returns to that member’s profile, retaining any open access panel and unsaved profile draft. Successful removal closes both dialogs. Individual role assignments remain inside the member profile; shared role definitions affect every assigned member.

- Insight Studio reports must stay within current server-authorized location access, including all retained report versions, shares and exports. Server-owned scope metadata and database policies/triggers enforce direct API access; validate again before browser PDF capture. Do not relabel unverifiable legacy snapshots as safe: create a fresh report with known permitted sources. Keep the isolated review-workspace boundary.

- Report sharing uses selectable email chips: select suggestions by click or arrow keys/Enter, or commit a full email with Enter/Tab. Do not require comma separators or show unsaved recipients as people who already have access. Keep server institution, membership and report-scope checks.

- Auth-created invited profiles resolve their role and institution from a matching, authorized server invitation plan before legacy profile seeders normalize/check them. Never trust editable Auth metadata as authority. Existing-profile upserts/email synchronization preserve current roles/scopes even after an old plan expires.

- Field Teams reads the selected workspace’s same canonical profile role, custom role name, explicit capabilities and effective group/location scope through the self-only team_permission_status RPC (access_version 2). Do not use field_teams_role, editable Auth metadata, email matching across projects or a guessed Viewer fallback as authority. Existing roles/scopes are not promoted or copied between projects. Mobile data reloads after a role/scope change.

- Member profile Remove uses the authorized complete account-removal API, including personal-file cleanup, retained company-record transfer and Auth deletion with profile/session/grant cascades. Direct profile-only deletion is blocked while its Auth identity exists; never silently reattach an orphan through Invite.

- Signup email stays fixed to the verified invitation recipient, including autofill. Reopening Sign in after abandoning authenticator or account setup clears that platform’s incomplete local session and starts with email/password; successful credential submission must still proceed to the required authenticator step. Completed sessions retain normal portal access.

- “Invite users” (team.users.invite) is separate from role/group management and governs invitations and resends through the UI, API and server reservation/delivery/profile checks. Existing custom roles receive no permission automatically. Built-in Admin/System Admin authority remains protected. Custom-role inviters can invite only same-institution reusable roles within their own permissions, inheriting their current server location/group scope; they cannot invite protected admin levels. Revocation is checked again before delivery and profile creation. Missing permission setup fails closed.
