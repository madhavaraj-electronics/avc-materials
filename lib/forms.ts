export const forms: Record<string, Record<string, string>> = {
  departments: { code: "text", name: "text", active: "checkbox" },
  semesters: { active: "checkbox" },
  subjects: {
    name: "text",
    code: "text",
    regulation: "text",
    description: "textarea?",
    image: "url?",
    units: "number",
  },
  subject_offerings: {
    department_id: "departments",
    semester: "semesters",
    subject_id: "subjects",
  },
  material_categories: { name: "text" },
  materials: {
    title: "text",
    subject_id: "subjects",
    category_id: "material_categories",
    unit: "number?",
    access: "free|preview|premium|download",
    video: "url?",
    published: "checkbox",
  },
  profiles: {
    approved: "checkbox",
    department_id: "departments",
    semester: "semesters",
  },
  announcements: { title: "text", body: "textarea" },
  access_plans: {
    name: "text",
    price_paise: "number",
    material_id: "materials?",
    subject_id: "subjects?",
    semester: "semesters?",
    days: "number?",
    download: "checkbox",
    active: "checkbox",
  },
  entitlements: { user_id: "profiles", plan_id: "access_plans" },
  orders: {},
  payment_transactions: {},
  access_logs: {},
  admin_audit_logs: {},
};
export const label = (s: string) =>
  s
    .replace(/_id$/, "")
    .replaceAll("_", " ")
    .replace(/^./, (c) => c.toUpperCase());
