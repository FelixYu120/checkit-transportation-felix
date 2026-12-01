# Product preferences

- Teams has two protected admin levels: System Admin (CheckIt-only global access) and institution Admin. Members use reusable institution-defined custom roles; per-person location scope is independent. Groups remain labels. Occupancy uses campuses/buildings and Traffic uses areas/lanes in the UI. Never promote existing members automatically.

- Edit team roles inside the member profile dialog, with Save beside Resend invite. Keep role dropdowns and save controls off team cards.

- Teams uses one invite form that accepts multiple emails by default, with no Bulk invite mode. Keep role descriptions out of the dialog. Use the shared app typography and consistent control spacing. Missing team-control backend functions must fail closed with a clear setup state.

- Regular Admins can create/edit and assign reusable custom roles within their own institution and location limits. Shared roles affecting wider members or live invite plans are protected. Only CheckIt/System Admins choose Admin/System Admin levels, change member scopes/groups, or remove members. Invitations from regular Admins remain fixed Admin with server-inherited scope. Groups organize people and never grant access; keep shared invite quotas. Show named location scopes separately from groups, with searchable selection and a selected count. Keep scope editing collapsed in member profiles until requested.

- Use “Locations” in the directory heading, counts, search, states, and back-arrow tooltip/accessibility label on both platforms. Do not show Occupancy or Transportation tags on cards. Internal institute IDs, routes and permissions stay unchanged.

- All institutes is a full-width page beneath the header, without sidebar/map panels or a centered content-width cap. Institute cards stretch across the available space.

- Enrich institute cards with an institute icon, available counts and a few permitted area names. Keep decorative arrows, open-action text, explanatory paragraphs, and Refresh out. Keep the sidebar back arrow above search, with the collapse control above search and aligned to its right edge. Use larger institute cards. Keep the sidebar controls and search outside the scrolling location list so the collapse icon remains anchored while scrolling.

- Keep one Analytics tab. Analytics navigation shows only the selected institute. CheckIt admins switch institutes using a subtle icon-only back arrow inside Analytics (keep its accessible label and tooltip); institute names have no background highlight; do not add a separate Institutes header tab.

- Selecting a dashboard area must use client navigation and keep the sidebar/map mounted; do not reload or clear the institute directory on route changes. The Institutes overview is visible and accessible only to CheckIt admins.

- Cross-institute portal access is reserved for `checkit_admin`. Other roles, including institute admins and CheckIt field operators, stay within their assigned institute.

- Backup notifications belong to each product's own notification bell. Transportation backup-bell integration is on hold; never route its alerts into Occupancy.

- On November 8, 2026, the user put previous-week traffic comparisons on hold. Do not implement them as part of other work. When the user next asks for software or feature suggestions, remind them that this comparison was deferred and can be revisited.

- Keep account-removal UI concise: use “Remove”, a short name-confirmation prompt, and no “permanent/permanently” wording or pending-removal label. Do not add explanatory product copy unless the user requests it.

- Account access follows email → signup → login using the chosen credentials, including after removal and re-invitation. Signup is invitation-only. Removed identities must not be silently restored by Invite. Signup and password reset return to login rather than automatically entering the portal.
- Make and test changes locally. Push to GitHub only when Jonathan explicitly asks. Felix manages Vercel publication for both platforms; do not publish to Vercel unless the user explicitly requests it again.
