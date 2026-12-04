const express = require('express');
const cors = require('cors');
const { Pool } = require('pg');

const app = express();
app.use(cors());
app.use(express.json());

const PORT = Number(process.env.PORT || 3001);
const APP_VERSION = process.env.APP_VERSION || 'v1.0.0';
const STORE_BANNER = `${process.env.STORE_BANNER || 'Velvet Matcha · Ceremonial Matcha Bar'} · CI/CD ${APP_VERSION}`;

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

const SEED_PRODUCTS = [
  {
    nombre: 'Ceremonial Oat Matcha Latte',
    categoria: 'Matcha',
    descripcion: 'Matcha ceremonial Uji batido a mano con leche de avena cremosa y hielo.',
    precio: 18.5,
    stock: 25,
    etiqueta: 'Bestseller'
  },
  {
    nombre: 'Strawberry Cloud Matcha',
    categoria: 'Matcha',
    descripcion: 'Capas de compota artesanal de fresa, leche vegetal y espuma de matcha.',
    precio: 21.0,
    stock: 18,
    etiqueta: 'Seasonal'
  },
  {
    nombre: 'Hojicha Vanilla Cream',
    categoria: 'Matcha',
    descripcion: 'Té verde tostado japonés con notas a caramelo y cold foam de vainilla.',
    precio: 19.0,
    stock: 15,
    etiqueta: 'House Favorite'
  },
  {
    nombre: 'Iced Honey Almond Latte',
    categoria: 'Café',
    descripcion: 'Espresso de origen único (Cajamarca) con miel floral y leche de almendras.',
    precio: 16.5,
    stock: 20,
    etiqueta: 'Specialty'
  },
  {
    nombre: 'Cold Brew Tonic Yuzu',
    categoria: 'Café',
    descripcion: 'Extracción en frío de 18 horas con agua tónica botánica y esencia de yuzu.',
    precio: 17.5,
    stock: 14,
    etiqueta: 'Refreshing'
  },
  {
    nombre: 'Matcha Basque Cheesecake',
    categoria: 'Postres',
    descripcion: 'Tarta vasca cremosa infusionada con matcha ceremonial y centro suave.',
    precio: 19.5,
    stock: 12,
    etiqueta: 'Artisan'
  },
  {
    nombre: 'Croissant de Pistacho & Matcha',
    categoria: 'Postres',
    descripcion: 'Masa hojaldrada con mantequilla francesa rellena de crema de pistacho.',
    precio: 15.0,
    stock: 16,
    etiqueta: 'Fresh Baked'
  }
];

async function initDatabase(retries = 15) {
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      await pool.query('CREATE SCHEMA IF NOT EXISTS menu_schema');
      await pool.query(`
        CREATE TABLE IF NOT EXISTS menu_schema.productos (
          id SERIAL PRIMARY KEY,
          nombre VARCHAR(120) NOT NULL UNIQUE,
          categoria VARCHAR(60) NOT NULL,
          descripcion TEXT NOT NULL,
          precio NUMERIC(10, 2) NOT NULL CHECK (precio > 0),
          stock INTEGER NOT NULL DEFAULT 0 CHECK (stock >= 0),
          etiqueta VARCHAR(50) DEFAULT 'Signature',
          disponible BOOLEAN NOT NULL DEFAULT TRUE,
          creado_en TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          actualizado_en TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);

      const { rows } = await pool.query('SELECT COUNT(*)::int AS total FROM menu_schema.productos');
      if (rows[0].total === 0) {
        for (const item of SEED_PRODUCTS) {
          await pool.query(
            `INSERT INTO menu_schema.productos (nombre, categoria, descripcion, precio, stock, etiqueta)
             VALUES ($1, $2, $3, $4, $5, $6)
             ON CONFLICT (nombre) DO NOTHING`,
            [item.nombre, item.categoria, item.descripcion, item.precio, item.stock, item.etiqueta]
          );
        }
        console.log('[menu-service] Catálogo inicial sembrado en menu_schema.productos');
      }

      dbReady = true;
      console.log('[menu-service] Base de datos inicializada correctamente');
      return;
    } catch (err) {
      console.error(`[menu-service] Intento ${attempt}/${retries} de conexión DB falló:`, err.message);
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
  console.error('[menu-service] No se pudo conectar a PostgreSQL tras múltiples intentos');
}

// Health endpoints (K8s probes + CloudFront check)
app.get(['/health', '/api/menu/health'], async (_req, res) => {
  try {
    if (!dbReady) {
      return res.status(503).json({ status: 'starting', service: 'menu-service', version: APP_VERSION });
    }
    await pool.query('SELECT 1');
    res.json({
      status: 'ok',
      service: 'menu-service',
      version: APP_VERSION,
      banner: STORE_BANNER,
      timestamp: new Date().toISOString()
    });
  } catch (err) {
    res.status(503).json({ status: 'error', service: 'menu-service', error: err.message });
  }
});

// CU-01: Listar productos del menú (con filtro opcional por categoría)
app.get('/api/menu', async (req, res) => {
  try {
    const { categoria } = req.query;
    let result;
    if (categoria && categoria !== 'Todos') {
      result = await pool.query(
        `SELECT id, nombre, categoria, descripcion, precio::float AS precio, stock, etiqueta, disponible
         FROM menu_schema.productos
         WHERE LOWER(categoria) = LOWER($1)
         ORDER BY id ASC`,
        [categoria]
      );
    } else {
      result = await pool.query(
        `SELECT id, nombre, categoria, descripcion, precio::float AS precio, stock, etiqueta, disponible
         FROM menu_schema.productos
         ORDER BY id ASC`
      );
    }
    res.json({
      service: 'menu-service',
      version: APP_VERSION,
      banner: STORE_BANNER,
      count: result.rows.length,
      items: result.rows
    });
  } catch (err) {
    console.error('[menu-service] Error listando menú:', err);
    res.status(500).json({ error: 'Error consultando el menú' });
  }
});

// Obtener detalle de un producto (usado también por ordenes-service vía K8s Service)
app.get('/api/menu/:id', async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) {
      return res.status(400).json({ error: 'ID de producto inválido' });
    }
    const result = await pool.query(
      `SELECT id, nombre, categoria, descripcion, precio::float AS precio, stock, etiqueta, disponible
       FROM menu_schema.productos WHERE id = $1`,
      [id]
    );
    if (result.rows.length === 0) {
      return res.status(404).json({ error: 'Producto no encontrado' });
    }
    res.json(result.rows[0]);
  } catch (err) {
    console.error('[menu-service] Error obteniendo producto:', err);
    res.status(500).json({ error: 'Error obteniendo el producto' });
  }
});

// CU-02: Crear un nuevo producto en la carta (Barista)
app.post('/api/menu', async (req, res) => {
  try {
    const { nombre, categoria, descripcion, precio, stock, etiqueta } = req.body;
    if (!nombre || !categoria || !descripcion || precio == null || Number(precio) <= 0) {
      return res.status(400).json({ error: 'Campos obligatorios: nombre, categoria, descripcion, precio > 0' });
    }
    const stockNum = Math.max(0, Number(stock ?? 10));
    const result = await pool.query(
      `INSERT INTO menu_schema.productos (nombre, categoria, descripcion, precio, stock, etiqueta, disponible)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id, nombre, categoria, descripcion, precio::float AS precio, stock, etiqueta, disponible`,
      [nombre.trim(), categoria.trim(), descripcion.trim(), Number(precio), stockNum, (etiqueta || 'New').trim(), stockNum > 0]
    );
    res.status(201).json(result.rows[0]);
  } catch (err) {
    if (err.code === '23505') {
      return res.status(409).json({ error: 'Ya existe un producto con ese nombre' });
    }
    console.error('[menu-service] Error creando producto:', err);
    res.status(500).json({ error: 'Error creando el producto' });
  }
});

// CU-02 & CU-03: Ajustar o descontar stock (delta negativo descuenta; delta positivo repone)
app.patch('/api/menu/:id/stock', async (req, res) => {
  try {
    const id = Number(req.params.id);
    const { delta, stock } = req.body;
    if (!Number.isInteger(id)) {
      return res.status(400).json({ error: 'ID inválido' });
    }

    let result;
    if (typeof delta === 'number' && Number.isInteger(delta)) {
      result = await pool.query(
        `UPDATE menu_schema.productos
         SET stock = stock + $1,
             disponible = (stock + $1) > 0,
             actualizado_en = NOW()
         WHERE id = $2 AND (stock + $1) >= 0
         RETURNING id, nombre, categoria, precio::float AS precio, stock, disponible`,
        [delta, id]
      );
      if (result.rows.length === 0) {
        return res.status(409).json({ error: 'Stock insuficiente o producto no encontrado' });
      }
    } else if (typeof stock === 'number' && Number.isInteger(stock) && stock >= 0) {
      result = await pool.query(
        `UPDATE menu_schema.productos
         SET stock = $1,
             disponible = $1 > 0,
             actualizado_en = NOW()
         WHERE id = $2
         RETURNING id, nombre, categoria, precio::float AS precio, stock, disponible`,
        [stock, id]
      );
      if (result.rows.length === 0) {
        return res.status(404).json({ error: 'Producto no encontrado' });
      }
    } else {
      return res.status(400).json({ error: 'Envía "delta" (entero) o "stock" (entero >= 0)' });
    }

    res.json(result.rows[0]);
  } catch (err) {
    console.error('[menu-service] Error actualizando stock:', err);
    res.status(500).json({ error: 'Error actualizando stock' });
  }
});

app.listen(PORT, () => {
  console.log(`[menu-service] ${APP_VERSION} escuchando en puerto ${PORT}`);
  initDatabase();
});
