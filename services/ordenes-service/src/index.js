const express = require('express');
const cors = require('cors');
const { Pool } = require('pg');
const { SQSClient, SendMessageCommand } = require('@aws-sdk/client-sqs');

const app = express();
app.use(cors());
app.use(express.json());

const PORT = Number(process.env.PORT || 3002);
const APP_VERSION = process.env.APP_VERSION || 'v1.0.0';
const MENU_SERVICE_URL = (process.env.MENU_SERVICE_URL || 'http://menu-service:3001').replace(/\/$/, '');
const SQS_QUEUE_URL = (process.env.SQS_QUEUE_URL || '').trim();
const FIDELIDAD_FALLBACK_URL = (process.env.FIDELIDAD_FALLBACK_URL || '').replace(/\/$/, '');
const AWS_REGION = process.env.AWS_REGION || 'us-east-1';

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
const VALID_ESTADOS = ['RECIBIDO', 'PREPARANDO', 'LISTO', 'ENTREGADO'];

async function initDatabase(retries = 15) {
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      await pool.query('CREATE SCHEMA IF NOT EXISTS ordenes_schema');
      await pool.query(`
        CREATE TABLE IF NOT EXISTS ordenes_schema.ordenes (
          id SERIAL PRIMARY KEY,
          cliente_nombre VARCHAR(120) NOT NULL,
          cliente_email VARCHAR(160) NOT NULL,
          notas TEXT DEFAULT '',
          total NUMERIC(10, 2) NOT NULL CHECK (total > 0),
          estado VARCHAR(30) NOT NULL DEFAULT 'RECIBIDO',
          evento_sqs_enviado BOOLEAN NOT NULL DEFAULT FALSE,
          creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          actualizado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);
      await pool.query(`
        CREATE TABLE IF NOT EXISTS ordenes_schema.orden_items (
          id SERIAL PRIMARY KEY,
          orden_id INTEGER NOT NULL REFERENCES ordenes_schema.ordenes(id) ON DELETE CASCADE,
          producto_id INTEGER NOT NULL,
          producto_nombre VARCHAR(140) NOT NULL,
          cantidad INTEGER NOT NULL CHECK (cantidad > 0),
          precio_unitario NUMERIC(10, 2) NOT NULL,
          personalizacion VARCHAR(200) DEFAULT 'Estándar'
        )
      `);
      dbReady = true;
      console.log('[ordenes-service] Base de datos inicializada correctamente');
      return;
    } catch (err) {
      console.error(`[ordenes-service] Intento ${attempt}/${retries} de conexión DB falló:`, err.message);
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
  console.error('[ordenes-service] No se pudo conectar a PostgreSQL tras múltiples intentos');
}

async function publishOrderEvent(payload) {
  if (sqsClient && SQS_QUEUE_URL) {
    await sqsClient.send(
      new SendMessageCommand({
        QueueUrl: SQS_QUEUE_URL,
        MessageBody: JSON.stringify(payload)
      })
    );
    console.log(`[ordenes-service] Evento ORDEN_CREADA enviado a Amazon SQS para orden #${payload.ordenId}`);
    return 'SQS';
  }

  if (FIDELIDAD_FALLBACK_URL) {
    const resp = await fetch(`${FIDELIDAD_FALLBACK_URL}/internal/eventos/orden-creada`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    if (!resp.ok) {
      throw new Error(`Fallback fidelidad respondió HTTP ${resp.status}`);
    }
    console.log(`[ordenes-service] Evento ORDEN_CREADA enviado vía fallback local para orden #${payload.ordenId}`);
    return 'LOCAL_FALLBACK';
  }

  return 'NONE';
}

app.get(['/health', '/api/ordenes/health'], async (_req, res) => {
  try {
    if (!dbReady) {
      return res.status(503).json({ status: 'starting', service: 'ordenes-service', version: APP_VERSION });
    }
    await pool.query('SELECT 1');
    res.json({
      status: 'ok',
      service: 'ordenes-service',
      version: APP_VERSION,
      sqsEnabled: Boolean(SQS_QUEUE_URL),
      menuServiceUrl: MENU_SERVICE_URL,
      timestamp: new Date().toISOString()
    });
  } catch (err) {
    res.status(503).json({ status: 'error', service: 'ordenes-service', error: err.message });
  }
});

// CU-04: Listar órdenes recientes con sus ítems
app.get('/api/ordenes', async (_req, res) => {
  try {
    const ordenesRes = await pool.query(
      `SELECT id, cliente_nombre, cliente_email, notas, total::float AS total, estado, evento_sqs_enviado, creado_en, actualizado_en
       FROM ordenes_schema.ordenes
       ORDER BY creado_en DESC
       LIMIT 50`
    );

    const ordenIds = ordenesRes.rows.map((o) => o.id);
    let itemsByOrden = {};
    if (ordenIds.length > 0) {
      const itemsRes = await pool.query(
        `SELECT orden_id, producto_id, producto_nombre, cantidad, precio_unitario::float AS precio_unitario, personalizacion
         FROM ordenes_schema.orden_items
         WHERE orden_id = ANY($1::int[])
         ORDER BY id ASC`,
        [ordenIds]
      );
      for (const item of itemsRes.rows) {
        if (!itemsByOrden[item.orden_id]) itemsByOrden[item.orden_id] = [];
        itemsByOrden[item.orden_id].push(item);
      }
    }

    const data = ordenesRes.rows.map((o) => ({ ...o, items: itemsByOrden[o.id] || [] }));
    res.json({ service: 'ordenes-service', version: APP_VERSION, count: data.length, ordenes: data });
  } catch (err) {
    console.error('[ordenes-service] Error listando órdenes:', err);
    res.status(500).json({ error: 'Error consultando órdenes' });
  }
});

app.get('/api/ordenes/:id', async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'ID inválido' });

    const ordenRes = await pool.query(
      `SELECT id, cliente_nombre, cliente_email, notas, total::float AS total, estado, evento_sqs_enviado, creado_en, actualizado_en
       FROM ordenes_schema.ordenes WHERE id = $1`,
      [id]
    );
    if (ordenRes.rows.length === 0) return res.status(404).json({ error: 'Orden no encontrada' });

    const itemsRes = await pool.query(
      `SELECT producto_id, producto_nombre, cantidad, precio_unitario::float AS precio_unitario, personalizacion
       FROM ordenes_schema.orden_items WHERE orden_id = $1`,
      [id]
    );
    res.json({ ...ordenRes.rows[0], items: itemsRes.rows });
  } catch (err) {
    console.error('[ordenes-service] Error obteniendo orden:', err);
    res.status(500).json({ error: 'Error obteniendo la orden' });
  }
});

// CU-03: Crear orden llamando a menu-service (Service K8s) y publicando evento en Amazon SQS
app.post('/api/ordenes', async (req, res) => {
  const { clienteNombre, clienteEmail, notas = '', items } = req.body;
  if (!clienteNombre || !clienteEmail || !Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ error: 'Debes enviar clienteNombre, clienteEmail y al menos 1 ítem' });
  }

  const normalizedEmail = String(clienteEmail).trim().toLowerCase();
  const validatedItems = [];
  const decrementedItems = [];

  try {
    // 1. Validar cada producto consultando a menu-service vía Kubernetes Service
    for (const reqItem of items) {
      const productoId = Number(reqItem.productoId);
      const cantidad = Number(reqItem.cantidad || 1);
      if (!Number.isInteger(productoId) || !Number.isInteger(cantidad) || cantidad <= 0) {
        return res.status(400).json({ error: 'Cada ítem debe tener productoId y cantidad enteros > 0' });
      }

      const menuResp = await fetch(`${MENU_SERVICE_URL}/api/menu/${productoId}`);
      if (menuResp.status === 404) {
        return res.status(404).json({ error: `Producto #${productoId} no existe en menu-service` });
      }
      if (!menuResp.ok) {
        return res.status(502).json({ error: 'No se pudo consultar menu-service' });
      }
      const producto = await menuResp.json();
      if (producto.stock < cantidad) {
        return res.status(409).json({
          error: `Stock insuficiente para ${producto.nombre} (disponible: ${producto.stock})`
        });
      }

      validatedItems.push({
        productoId: producto.id,
        productoNombre: producto.nombre,
        precioUnitario: Number(producto.precio),
        cantidad,
        personalizacion: String(reqItem.personalizacion || 'Leche de avena · Hielo normal').slice(0, 200)
      });
    }

    // 2. Descontar stock en menu-service vía PATCH /api/menu/:id/stock
    for (const item of validatedItems) {
      const patchResp = await fetch(`${MENU_SERVICE_URL}/api/menu/${item.productoId}/stock`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ delta: -item.cantidad })
      });
      if (!patchResp.ok) {
        // Compensación: devolver stock ya descontado
        for (const prev of decrementedItems) {
          await fetch(`${MENU_SERVICE_URL}/api/menu/${prev.productoId}/stock`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ delta: prev.cantidad })
          }).catch(() => {});
        }
        return res.status(409).json({ error: `No se pudo reservar stock para ${item.productoNombre}` });
      }
      decrementedItems.push(item);
    }

    // 3. Persistir orden en ordenes_schema
    const total = Number(
      validatedItems.reduce((acc, it) => acc + it.precioUnitario * it.cantidad, 0).toFixed(2)
    );

    const client = await pool.connect();
    let orden;
    try {
      await client.query('BEGIN');
      const ordenRes = await client.query(
        `INSERT INTO ordenes_schema.ordenes (cliente_nombre, cliente_email, notas, total, estado)
         VALUES ($1, $2, $3, $4, 'RECIBIDO')
         RETURNING id, cliente_nombre, cliente_email, notas, total::float AS total, estado, creado_en`,
        [clienteNombre.trim(), normalizedEmail, String(notas).trim(), total]
      );
      orden = ordenRes.rows[0];

      for (const item of validatedItems) {
        await client.query(
          `INSERT INTO ordenes_schema.orden_items (orden_id, producto_id, producto_nombre, cantidad, precio_unitario, personalizacion)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [orden.id, item.productoId, item.productoNombre, item.cantidad, item.precioUnitario, item.personalizacion]
        );
      }
      await client.query('COMMIT');
    } catch (dbErr) {
      await client.query('ROLLBACK');
      throw dbErr;
    } finally {
      client.release();
    }

    // 4. Publicar evento asíncrono a Amazon SQS para fidelidad-service
    let eventChannel = 'NONE';
    let eventoEnviado = false;
    try {
      eventChannel = await publishOrderEvent({
        eventType: 'ORDEN_CREADA',
        ordenId: orden.id,
        clienteNombre: orden.cliente_nombre,
        clienteEmail: orden.cliente_email,
        total: orden.total,
        timestamp: new Date().toISOString()
      });
      eventoEnviado = eventChannel !== 'NONE';
      if (eventoEnviado) {
        await pool.query('UPDATE ordenes_schema.ordenes SET evento_sqs_enviado = TRUE WHERE id = $1', [orden.id]);
      }
    } catch (sqsErr) {
      // Desacoplado: la orden se mantiene confirmada aunque el bus de eventos falle temporalmente
      console.error('[ordenes-service] Advertencia: no se pudo publicar evento de fidelidad:', sqsErr.message);
    }

    res.status(201).json({
      ...orden,
      evento_sqs_enviado: eventoEnviado,
      eventChannel,
      puntosEstimados: Math.max(5, Math.round(orden.total * 2)),
      items: validatedItems
    });
  } catch (err) {
    console.error('[ordenes-service] Error creando orden:', err);
    res.status(500).json({ error: 'Error procesando la orden' });
  }
});

// CU-04: Actualizar estado de preparación de la orden
app.patch('/api/ordenes/:id/estado', async (req, res) => {
  try {
    const id = Number(req.params.id);
    const estado = String(req.body.estado || '').toUpperCase();
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'ID inválido' });
    if (!VALID_ESTADOS.includes(estado)) {
      return res.status(400).json({ error: `Estado inválido. Valores permitidos: ${VALID_ESTADOS.join(', ')}` });
    }

    const result = await pool.query(
      `UPDATE ordenes_schema.ordenes
       SET estado = $1, actualizado_en = NOW()
       WHERE id = $2
       RETURNING id, cliente_nombre, cliente_email, total::float AS total, estado, actualizado_en`,
      [estado, id]
    );
    if (result.rows.length === 0) return res.status(404).json({ error: 'Orden no encontrada' });
    res.json(result.rows[0]);
  } catch (err) {
    console.error('[ordenes-service] Error actualizando estado:', err);
    res.status(500).json({ error: 'Error actualizando el estado de la orden' });
  }
});

app.listen(PORT, () => {
  console.log(`[ordenes-service] ${APP_VERSION} escuchando en puerto ${PORT}`);
  initDatabase();
});
