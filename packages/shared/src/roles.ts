export const ORG_TYPES = [
  'PLATFORM', 'INSURER', 'BROKER', 'BANK_CORPORATE_AGENT', 'HOSPITAL', 'GARAGE',
  'SURVEYOR_FIRM', 'CORPORATE', 'PSP', 'REGULATOR', 'CUSTOMER',
] as const;
export type OrgType = (typeof ORG_TYPES)[number];

export const ROLES = [
  'PLATFORM_ADMIN',
  'INSURER_ADMIN', 'PRODUCT_MANAGER', 'HEAD_OF_UNDERWRITING', 'UNDERWRITER',
  'CLAIMS_OFFICER', 'CLAIMS_MANAGER', 'FINANCE_MAKER', 'FINANCE_CHECKER', 'COMPLIANCE', 'EXECUTIVE',
  'AGENT', 'BANK_RM', 'BROKER_USER',
  'HOSPITAL_DESK', 'GARAGE_USER', 'SURVEYOR',
  'CORPORATE_HR',
  'CUSTOMER', 'NOMINEE',
  'REGULATOR_VIEWER',
] as const;
export type Role = (typeof ROLES)[number];

/** Which portal a role lands in. */
export const ROLE_PORTAL: Record<Role, string> = {
  PLATFORM_ADMIN: 'admin',
  INSURER_ADMIN: 'insurer', PRODUCT_MANAGER: 'insurer', HEAD_OF_UNDERWRITING: 'insurer', UNDERWRITER: 'insurer',
  CLAIMS_OFFICER: 'insurer', CLAIMS_MANAGER: 'insurer', FINANCE_MAKER: 'insurer', FINANCE_CHECKER: 'insurer',
  COMPLIANCE: 'insurer', EXECUTIVE: 'insurer',
  AGENT: 'agent', BANK_RM: 'agent', BROKER_USER: 'agent',
  HOSPITAL_DESK: 'partner', GARAGE_USER: 'partner', SURVEYOR: 'partner',
  CORPORATE_HR: 'corporate',
  CUSTOMER: 'customer', NOMINEE: 'customer',
  REGULATOR_VIEWER: 'regulator',
};
