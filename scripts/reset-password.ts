// Restablece (o crea) un usuario administrador desde la terminal.
// Uso: npm run admin:reset-password -- correo@dominio.com NuevaClave123
import '../src/env.js';
import { get } from '../src/db/database.js';
import { users } from '../src/server/auth.js';

const [email, password] = process.argv.slice(2);
if (!email || !password) {
  console.error('Uso: npm run admin:reset-password -- correo@dominio.com NuevaClave123');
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
