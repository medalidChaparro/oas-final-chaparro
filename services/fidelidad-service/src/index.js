const express = require('express');
const cors = require('cors');
const { Pool } = require('pg');
const { SQSClient, ReceiveMessageCommand, DeleteMessageCommand } = require('@aws-sdk/client-sqs');

const app = express();
app.use(cors());
app.use(express.json());

const PORT = Number(process.env.PORT || 3003);
const APP_VERSION = process.env.APP_VERSION || 'v1.0.0';
const SQS_QUEUE_URL = (process.env.SQS_QUEUE_URL || '').trim();
const AWS_REGION = process.env.AWS_REGION || 'us-east-1';
const REWARD_COST = 50;

const sqsClient = SQS_QUEUE_URL ? new SQSClient({ region: AWS_REGION }) : null;

const pool = new Pool({
  host: process.env.DB_HOST || 'localhost',
  port: Number(process.env.DB_PORT || 5432),
  database: process.env.DB_NAME || 'velvetmatcha',
  user: process.env.DB_USER || 'velvetadmin',
  password: process.env.DB_PASSWORD || 'velvetpass123',
  ssl: process.env.DB_SSL === 'true' ? { rejectUnauthorized: false } : false,
  max: 10,
  idleTimeoutMillis: 30000
});

let dbReady = false;
let sqsMessagesProcessed = 0;

function computeNivel(puntosAcumulados) {
  if (puntosAcumulados >= 200) return 'Grand Matcha';
  if (puntosAcumulados >= 80) return 'Ceremonial';
  return 'Seed';
}

async function initDatabase(retries = 15) {
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      await pool.query('CREATE SCHEMA IF NOT EXISTS fidelidad_schema');
      await pool.query(`
        CREATE TABLE IF NOT EXISTS fidelidad_schema.clientes_puntos (
          email VARCHAR(160) PRIMARY KEY,
          nombre VARCHAR(120) NOT NULL,
          puntos_disponibles INTEGER NOT NULL DEFAULT 0 CHECK (puntos_disponibles >= 0),
          puntos_acumulados INTEGER NOT NULL DEFAULT 0 CHECK (puntos_acumulados >= 0),
          actualizado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);
      await pool.query(`
        CREATE TABLE IF NOT EXISTS fidelidad_schema.movimientos_puntos (
          id SERIAL PRIMARY KEY,
          email VARCHAR(160) NOT NULL REFERENCES fidelidad_schema.clientes_puntos(email) ON DELETE CASCADE,
          orden_id INTEGER UNIQUE,
          tipo VARCHAR(20) NOT NULL,
          puntos INTEGER NOT NULL,
          origen VARCHAR(40) NOT NULL DEFAULT 'SQS',
          descripcion TEXT NOT NULL,
          creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);
      await pool.query(`
        CREATE TABLE IF NOT EXISTS fidelidad_schema.canjes (
          id SERIAL PRIMARY KEY,
          email VARCHAR(160) NOT NULL REFERENCES fidelidad_schema.clientes_puntos(email) ON DELETE CASCADE,
          recompensa VARCHAR(160) NOT NULL,
          codigo_cupon VARCHAR(40) NOT NULL,
          puntos_usados INTEGER NOT NULL,
          creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);
      dbReady = true;
      console.log('[fidelidad-service] Base de datos inicializada correctamente');
      if (sqsClient && SQS_QUEUE_URL) {
        startSqsConsumer();
      }
      return;
    } catch (err) {
      console.error(`[fidelidad-service] Intento ${attempt}/${retries} de conexión DB falló:`, err.message);
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
  console.error('[fidelidad-service] No se pudo conectar a PostgreSQL tras múltiples intentos');
}

async function processOrderCreatedEvent(event, origen = 'SQS') {
  const email = String(event.clienteEmail || '').trim().toLowerCase();
  const nombre = String(event.clienteNombre || 'Cliente Velvet').trim();
  const ordenId = Number(event.ordenId);
  const total = Number(event.total || 0);
  if (!email || !Number.isInteger(ordenId) || total <= 0) {
    console.warn('[fidelidad-service] Evento inválido ignorado:', event);
    return;
  }

  // 2 puntos por cada S/ 1.00 (mínimo 5 pts) para facilitar pruebas de canje
  const puntosGanados = Math.max(5, Math.round(total * 2));
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Idempotencia por orden_id
    const exists = await client.query(
      'SELECT id FROM fidelidad_schema.movimientos_puntos WHERE orden_id = $1',
      [ordenId]
    );
    if (exists.rows.length > 0) {
      await client.query('COMMIT');
      console.log(`[fidelidad-service] Orden #${ordenId} ya acreditada (idempotente)`);
      return;
    }

    await client.query(
      `INSERT INTO fidelidad_schema.clientes_puntos (email, nombre, puntos_disponibles, puntos_acumulados, actualizado_en)
       VALUES ($1, $2, $3, $3, NOW())
       ON CONFLICT (email) DO UPDATE
       SET nombre = EXCLUDED.nombre,
           puntos_disponibles = fidelidad_schema.clientes_puntos.puntos_disponibles + $3,
           puntos_acumulados = fidelidad_schema.clientes_puntos.puntos_acumulados + $3,
           actualizado_en = NOW()`,
      [email, nombre, puntosGanados]
    );

    await client.query(
      `INSERT INTO fidelidad_schema.movimientos_puntos (email, orden_id, tipo, puntos, origen, descripcion)
       VALUES ($1, $2, 'ACUMULACION', $3, $4, $5)`,
      [email, ordenId, puntosGanados, origen, `Puntos por Orden #${ordenId} (S/ ${total.toFixed(2)})`]
    );

    await client.query('COMMIT');
    sqsMessagesProcessed += 1;
    console.log(`[fidelidad-service] +${puntosGanados} pts acreditados a ${email} (Orden #${ordenId} vía ${origen})`);
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function startSqsConsumer() {
  console.log('[fidelidad-service] Iniciando consumidor Amazon SQS (long polling 20s)...');
  const poll = async () => {
    try {
      const response = await sqsClient.send(
        new ReceiveMessageCommand({
          QueueUrl: SQS_QUEUE_URL,
          MaxNumberOfMessages: 5,
          WaitTimeSeconds: 20
        })
      );

      if (response.Messages && response.Messages.length > 0) {
        for (const msg of response.Messages) {
          try {
            const payload = JSON.parse(msg.Body);
            await processOrderCreatedEvent(payload, 'AMAZON_SQS');
            await sqsClient.send(
              new DeleteMessageCommand({
                QueueUrl: SQS_QUEUE_URL,
                ReceiptHandle: msg.ReceiptHandle
              })
            );
          } catch (msgErr) {
            console.error('[fidelidad-service] Error procesando mensaje SQS:', msgErr.message);
          }
        }
      }
    } catch (pollErr) {
      console.error('[fidelidad-service] Error consultando Amazon SQS:', pollErr.message);
      await new Promise((r) => setTimeout(r, 5000));
    }
    setImmediate(poll);
  };
  poll();
}

app.get(['/health', '/api/fidelidad/health'], async (_req, res) => {
  try {
    if (!dbReady) {
      return res.status(503).json({ status: 'starting', service: 'fidelidad-service', version: APP_VERSION });
    }
    await pool.query('SELECT 1');
    res.json({
      status: 'ok',
      service: 'fidelidad-service',
      version: APP_VERSION,
      sqsConsumerActive: Boolean(sqsClient && SQS_QUEUE_URL),
      sqsMessagesProcessed,
      timestamp: new Date().toISOString()
    });
  } catch (err) {
    res.status(503).json({ status: 'error', service: 'fidelidad-service', error: err.message });
  }
});

// Endpoint interno usado SOLO como fallback en Docker Compose local cuando SQS no está configurado
app.post('/internal/eventos/orden-creada', async (req, res) => {
  try {
    await processOrderCreatedEvent(req.body, 'LOCAL_FALLBACK');
    res.status(202).json({ status: 'processed' });
  } catch (err) {
    console.error('[fidelidad-service] Error en evento local:', err);
    res.status(500).json({ error: 'Error procesando evento' });
  }
});

// Listar miembros del Velvet Club
app.get('/api/fidelidad', async (_req, res) => {
  try {
    const result = await pool.query(
      `SELECT email, nombre, puntos_disponibles, puntos_acumulados, actualizado_en
       FROM fidelidad_schema.clientes_puntos
       ORDER BY puntos_acumulados DESC
       LIMIT 30`
    );
    const miembros = result.rows.map((row) => ({
      ...row,
      nivel: computeNivel(row.puntos_acumulados)
    }));
    res.json({ service: 'fidelidad-service', version: APP_VERSION, count: miembros.length, miembros });
  } catch (err) {
    console.error('[fidelidad-service] Error listando miembros:', err);
    res.status(500).json({ error: 'Error consultando Velvet Club' });
  }
});

// CU-05: Consultar saldo, nivel, historial y canjes de un cliente
app.get('/api/fidelidad/:email', async (req, res) => {
  try {
    const email = decodeURIComponent(req.params.email).trim().toLowerCase();
    const clienteRes = await pool.query(
      `SELECT email, nombre, puntos_disponibles, puntos_acumulados, actualizado_en
       FROM fidelidad_schema.clientes_puntos WHERE email = $1`,
      [email]
    );

    if (clienteRes.rows.length === 0) {
      return res.json({
        email,
        nombre: 'Aún sin pedidos',
        puntos_disponibles: 0,
        puntos_acumulados: 0,
        nivel: 'Seed',
        puedeCanjear: false,
        costoRecompensa: REWARD_COST,
        movimientos: [],
        canjes: []
      });
    }

    const cliente = clienteRes.rows[0];
    const [movRes, canjesRes] = await Promise.all([
      pool.query(
        `SELECT id, orden_id, tipo, puntos, origen, descripcion, creado_en
         FROM fidelidad_schema.movimientos_puntos
         WHERE email = $1 ORDER BY creado_en DESC LIMIT 20`,
        [email]
      ),
      pool.query(
        `SELECT id, recompensa, codigo_cupon, puntos_usados, creado_en
         FROM fidelidad_schema.canjes
         WHERE email = $1 ORDER BY creado_en DESC LIMIT 10`,
        [email]
      )
    ]);

    res.json({
      ...cliente,
      nivel: computeNivel(cliente.puntos_acumulados),
      puedeCanjear: cliente.puntos_disponibles >= REWARD_COST,
      costoRecompensa: REWARD_COST,
      movimientos: movRes.rows,
      canjes: canjesRes.rows
    });
  } catch (err) {
    console.error('[fidelidad-service] Error consultando cliente:', err);
    res.status(500).json({ error: 'Error consultando puntos del cliente' });
  }
});

// CU-05: Canjear 50 puntos por una bebida de cortesía
app.post('/api/fidelidad/:email/canjear', async (req, res) => {
  const email = decodeURIComponent(req.params.email).trim().toLowerCase();
  const recompensa = String(req.body.recompensa || 'Ceremonial Matcha Latte de Cortesía').trim();

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const updated = await client.query(
      `UPDATE fidelidad_schema.clientes_puntos
       SET puntos_disponibles = puntos_disponibles - $1,
           actualizado_en = NOW()
       WHERE email = $2 AND puntos_disponibles >= $1
       RETURNING email, nombre, puntos_disponibles, puntos_acumulados`,
      [REWARD_COST, email]
    );

    if (updated.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: `Necesitas al menos ${REWARD_COST} puntos disponibles para canjear` });
    }

    const codigoCupon = `VELVET-${Math.random().toString(36).substring(2, 8).toUpperCase()}`;
    const canjeRes = await client.query(
      `INSERT INTO fidelidad_schema.canjes (email, recompensa, codigo_cupon, puntos_usados)
       VALUES ($1, $2, $3, $4)
       RETURNING id, email, recompensa, codigo_cupon, puntos_usados, creado_en`,
      [email, recompensa, codigoCupon, REWARD_COST]
    );

    await client.query(
      `INSERT INTO fidelidad_schema.movimientos_puntos (email, tipo, puntos, origen, descripcion)
       VALUES ($1, 'CANJE', $2, 'VELVET_CLUB', $3)`,
      [email, -REWARD_COST, `Canje: ${recompensa} (${codigoCupon})`]
    );

    await client.query('COMMIT');
    res.status(201).json({
      canje: canjeRes.rows[0],
      saldoRestante: updated.rows[0].puntos_disponibles
    });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('[fidelidad-service] Error canjeando recompensa:', err);
    res.status(500).json({ error: 'Error procesando canje' });
  } finally {
    client.release();
  }
});

app.listen(PORT, () => {
  console.log(`[fidelidad-service] ${APP_VERSION} escuchando en puerto ${PORT}`);
  initDatabase();
});
