// Who sees what of System settings, shared by the page, its routes and the sidebar.

/** Permission needed for each administration section of System settings. */
export const ADMIN_SECTION_PERMS = { roles: 'roles.view', events: 'events.view', audit: 'audit.view', imports: 'imports.manage' };

/** Who may open System settings at all: anyone who can see at least one of its sections. */
export const SETTINGS_PERMS = ['settings.view', ...Object.values(ADMIN_SECTION_PERMS)];

/** Organization (federation) accounts keep Events & calendar in their sidebar; for the Centre it is a section of System settings. */
export const eventsInSidebar = (user) => user?.role?.scope === 'department';

/** The administration sections of System settings this person may open. */
export const adminSections = (can, user) => Object.keys(ADMIN_SECTION_PERMS)
  .filter((k) => can(ADMIN_SECTION_PERMS[k]) && !(k === 'events' && eventsInSidebar(user)));

/** System settings is listed in the sidebar when the person can open at least one of its sections. */
export const settingsVisible = (can, user) => can('settings.view') || adminSections(can, user).length > 0;
