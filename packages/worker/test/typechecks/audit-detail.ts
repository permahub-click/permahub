import type { DomainCommandPlan } from '../../src/modules/control-plane/commands';
const allowed: DomainCommandPlan['auditDetail'] = { released_fqdn: 'old.permahub.click' };
// @ts-expect-error Audit details must reject arbitrary fields that could contain secrets.
const forbidden: DomainCommandPlan['auditDetail'] = { private_key: 'secret' };
void allowed;
void forbidden;
