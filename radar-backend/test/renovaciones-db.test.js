const { test } = require('node:test');
const assert = require('node:assert/strict');

test('integración PostgreSQL: renovación e historial, sin persistir datos de prueba', { skip: process.env.RUN_DB_TESTS !== '1' }, async () => {
  require('dotenv').config();
  const pool = require('../db');
  const express = require('express');
  const usuario = { id: process.env.DB_TEST_USER_ID, email: process.env.DB_TEST_USER_EMAIL };
  assert.ok(usuario.id && usuario.email, 'Configura la cuenta admin o cobrador de staging');
  const cobrador = { id: process.env.DB_TEST_COBRADOR_ID, email: process.env.DB_TEST_COBRADOR_EMAIL };
  assert.ok(cobrador.id && cobrador.email, 'Configura la cuenta cobrador de staging');
  const db = pool.conUsuario(usuario);
  let client = await db.connect();
  let actor = usuario;
  try {
    const { rows: [antes] } = await db.query(`select id, xmin::text as version,
      fecha_fin_contrato::text as fin, estado_renovacion_2026 as estado,
      (greatest(fecha_fin_contrato, (now() at time zone 'America/La_Paz')::date) + 365)::text as nueva
      from radar.registros_gps order by id limit 1`);
    assert.ok(antes);
    let auditId;
    const adaptador = { connect: async () => ({
      async query(sql, params) {
        if (sql === 'COMMIT') {
          const { rows: [actual] } = await client.query('select fecha_fin_contrato::text as fin, estado_renovacion_2026 as estado from radar.registros_gps where id=$1', [antes.id]);
          assert.equal(actual.fin, antes.nueva);
          assert.equal(actual.estado, 'RENOVADO');
          const { rows: [audit] } = await client.query('select registro_id, fecha_fin_anterior::text as fin, responsable, identidad_verificada from radar.historial_renovaciones where id=$1', [auditId]);
          assert.equal(audit.registro_id, antes.id);
          assert.equal(audit.fin, antes.fin);
          assert.equal(audit.responsable, actor.email);

          assert.equal(audit.identidad_verificada, true);
          // Nunca confirmar la renovación del registro real usado por la prueba.
          return client.query('ROLLBACK');
        }
        const result = await client.query(sql, params);
        if (sql.startsWith('insert')) {
          assert.equal(params[2], actor.id);
          auditId = result.rows[0].id;
        }
        return result;
      },
      release() {},
    }) };
    const app = express();
    app.use(express.json());
    app.use((req, res, next) => {
      req.db = adaptador;
      req.usuario = actor;
      req.rol = req.get('X-Test-Role');
      next();
    });
    app.use(require('../routes/dashboard'));
    const server = app.listen(0, '127.0.0.1');
    try {
      await require('node:events').once(server, 'listening');
      const endpoint = 'http://127.0.0.1:' + server.address().port + '/equipos/' + antes.id + '/renovar';
      for (const [rol, esperado] of [['lector', 403], ['admin', 201], ['cobrador', 201]]) {
        if (rol === 'cobrador') {
          const otroCliente = await pool.conUsuario(cobrador).connect();
          client.release();
          client = otroCliente;
          actor = cobrador;
        }
        const response = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Test-Role': rol },
          body: JSON.stringify({
            anio: 2026, fecha_fin_nueva: antes.nueva, version: antes.version,
            usuario_id: '00000000-0000-4000-8000-000000000000',
            motivo: 'Verificación transaccional con rollback',
          }),
        });
        assert.equal(response.status, esperado);
      }
    } finally {
      await new Promise(resolve => server.close(resolve));
    }
    const { rows: [despues] } = await db.query('select fecha_fin_contrato::text as fin, estado_renovacion_2026 as estado from radar.registros_gps where id=$1', [antes.id]);
    assert.deepEqual(despues, { fin: antes.fin, estado: antes.estado });
    assert.equal((await db.query('select id from radar.historial_renovaciones where id=$1', [auditId])).rowCount, 0);
  } finally {
    await client.query('ROLLBACK');
    client.release();
    await pool.end();
  }
});
