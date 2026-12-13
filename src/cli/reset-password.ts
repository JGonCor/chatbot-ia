// Restablece (o crea) un usuario administrador desde la terminal.
// Desarrollo: npm run admin:reset-password -- correo@dominio.com NuevaClave123
// Producción: node dist/cli/reset-password.js correo@dominio.com NuevaClave123
//   (en Docker: docker exec bot-<cliente> node dist/cli/reset-password.js ...)
import '../env.js';
import { get } from '../db/database.js';
import { users } from '../server/auth.js';

const [email, password] = process.argv.slice(2);
if (!email || !password) {
  console.error('Uso: node dist/cli/reset-password.js correo@dominio.com NuevaClave123');
  process.exit(1);
}
const existing = get<{ id: number }>('SELECT id FROM users WHERE email = ?', email);
if (existing) {
  users.setPassword(existing.id, password);
  console.log(`Contraseña actualizada para ${email}.`);
} else {
  users.create(email, 'Administrador', password, 'admin');
  console.log(`Administrador ${email} creado.`);
}
