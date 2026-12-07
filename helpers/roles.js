const ROLE_LABELS = { estudante: "Estudante", professor: "Professor(a)", staff: "Servidor(a)" };

function authorRoleLabel({ role, isAdmin } = {}) {
  if (isAdmin) return "Staff";
  return ROLE_LABELS[role] || "Estudante";
}

module.exports = { authorRoleLabel };
