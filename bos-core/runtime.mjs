// BOS Core v1: server-side composition boundary; persistence and identity are injected.
export class BosError extends Error {
  constructor(code) { super(code); this.code = code; }
}
export function requireBos(condition, code) { if (!condition) throw new BosError(code); }
const copy = value => structuredClone(value);
const checkpoints = Object.freeze(['safe-work', 'red-hold', 'company-record']);
export { checkpoints };

export function memoryStore() {
  const scopes = new Map();
  return {
    // Synchronous transaction: commit the module state and audit only on success.
    transaction(scope, run) {
      const draft = copy(scopes.get(scope) ?? { onboards: {}, modules: {}, audit: [] });
      const result = copy(run(draft));
      scopes.set(scope, draft);
      return result;
    }
  };
}
export function createCore({ identity, tenants, modules, store = memoryStore(), now = () => new Date().toISOString() }) {
  requireBos(typeof identity === 'function', 'IDENTITY_ADAPTER_REQUIRED');
  const registry = new Map();
  for (const module of modules) {
    requireBos(module.api === 1 && /^[a-z][a-z-]*$/.test(module.id) && !registry.has(module.id), 'INVALID_MODULE_CONTRACT');
    registry.set(module.id, module);
  }
  const config = copy(tenants);
  function run(session, siteId, operation) {
    const authenticated = identity(session); // only from the trusted adapter, never user-supplied identity/role
    requireBos(authenticated && typeof authenticated.userId === 'string' && authenticated.userId, 'SIGN_IN_REQUIRED');
    const { tenantId, userId } = authenticated;
    const tenant = Object.hasOwn(config, tenantId) && config[tenantId];
    const site = tenant && Object.hasOwn(tenant.sites, siteId) && tenant.sites[siteId];
    const role = site && Object.hasOwn(site.members, userId) && site.members[userId];
    requireBos(role, 'SITE_ACCESS_DENIED');
    return store.transaction(JSON.stringify([tenantId, siteId]), draft => {
      const actor = Object.freeze({ tenantId, siteId, userId, role });
      const time = now();
      const audit = (action, recordId = null) => draft.audit.push({ action, recordId, tenantId, siteId, actor: userId, role, at: time });
      const enabled = id => registry.has(id) && site.modules.includes(id);
      const approvalKey = JSON.stringify([userId, tenant.ackVersion]);
      const approved = () => Boolean(draft.onboards[approvalKey]);
      const siteRole = id => typeof id === 'string' && Object.hasOwn(site.members, id) ? site.members[id] : null;
      const context = Object.freeze({ actor, time, audit, siteRole, requireRole: (...allowed) => requireBos(allowed.includes(role), 'ROLE_DENIED') });
      return operation({ draft, context, enabled, approvalKey, approved, tenant });
    });
  }
  return Object.freeze({
    enter(session, siteId) {
      return run(session, siteId, ({ context: { actor }, enabled, approved, tenant }) =>
        ({ actor, needsAcknowledgment: !approved(), acknowledgmentVersion: tenant.ackVersion, checkpoints, modules: approved() ? [...registry.keys()].filter(enabled) : [] }));
    },
    acknowledge(session, siteId, input) {
      return run(session, siteId, ({draft, context, approvalKey, approved, tenant}) => {
        requireBos(input?.version === tenant.ackVersion, 'ACK_VERSION_CHANGED');
        requireBos(Array.isArray(input.checks) && input.checks.length === checkpoints.length && checkpoints.every(x => input.checks.includes(x)), 'COMPLETE_ALL_CHECKPOINTS');
        requireBos(typeof input.initials === 'string' && /^[A-Za-z]{2,6}$/.test(input.initials.trim()), 'INITIALS_REQUIRED');
        if (!approved()) {
          draft.onboards[approvalKey] = { at: context.time, initials: input.initials.trim().toUpperCase(), version: tenant.ackVersion };
          context.audit('core.acknowledged');
        }
        return draft.onboards[approvalKey];
      });
    },
    invoke(session, siteId, id, action, input = {}) {
      return run(session, siteId, ({ draft, context, enabled, approved }) => {
        requireBos(approved(), 'ACKNOWLEDGMENT_REQUIRED');
        requireBos(enabled(id), 'MODULE_DISABLED');
        requireBos(input && typeof input === 'object' && !Array.isArray(input), 'INVALID_INPUT');
        const module = registry.get(id);
        requireBos(Object.hasOwn(module.actions, action), 'UNKNOWN_ACTION');
        const state = draft.modules[id] ??= module.init();
        // Cross-module reads go through explicitly exported summaries, never tables.
        const summary = other => {
          requireBos(other !== id && enabled(other), 'MODULE_DISABLED');
          const source = registry.get(other);
          requireBos(typeof source.summary === 'function', 'SUMMARY_UNAVAILABLE');
          return copy(source.summary(context, draft.modules[other] ?? source.init()));
        };
        return module.actions[action](Object.freeze({ ...context, summary }), state, copy(input));
      });
    },
    audit(session, siteId) {
      return run(session, siteId, ({ draft, context, approved }) => {
        requireBos(approved(), 'ACKNOWLEDGMENT_REQUIRED');
        context.requireRole('plant', 'safety', 'owner');
        return draft.audit;
      });
    }
  });
}
