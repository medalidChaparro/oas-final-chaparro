const state = {
  categoria: 'Todos',
  menu: [],
  cart: [],
  currentClubEmail: ''
};

function showToast(msg, isError = false) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.toggle('error', isError);
  el.classList.remove('hidden');
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => el.classList.add('hidden'), 4200);
}

async function apiFetch(url, options = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Error HTTP ${res.status}`);
  }
  return data;
}

// Tabs navigation
document.querySelectorAll('.tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
    document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById(`tab-${btn.dataset.tab}`).classList.add('active');
    if (btn.dataset.tab === 'barista') {
      loadOrders();
      renderStockControls();
    }
    if (btn.dataset.tab === 'club') {
      loadClubMembers();
      if (state.currentClubEmail) loadClubProfile(state.currentClubEmail);
    }
  });
});

// Category filter chips
document.querySelectorAll('.chip').forEach((chip) => {
  chip.addEventListener('click', () => {
    document.querySelectorAll('.chip').forEach((c) => c.classList.remove('active'));
    chip.classList.add('active');
    state.categoria = chip.dataset.cat;
    loadMenu();
  });
});

// Load menu (CU-01)
async function loadMenu() {
  const grid = document.getElementById('menu-grid');
  try {
    const query = state.categoria && state.categoria !== 'Todos'
      ? `?categoria=${encodeURIComponent(state.categoria)}`
      : '';
    const data = await apiFetch(`/api/menu${query}`);
    state.menu = data.items || [];

    if (data.version) {
      document.getElementById('menu-version-badge').textContent = data.version;
    }
    if (data.banner) {
      document.getElementById('store-banner').textContent = data.banner;
    }

    if (state.menu.length === 0) {
      grid.innerHTML = '<p class="empty-state">No hay productos en esta categoría.</p>';
      return;
    }

    grid.innerHTML = state.menu
      .map(
        (item) => `
      <article class="product-card">
        <div>
          <div class="product-top">
            <span class="tag">${item.etiqueta || item.categoria}</span>
            <span class="stock-pill ${item.stock <= 3 ? 'low' : ''}">Stock: ${item.stock}</span>
          </div>
          <h3>${item.nombre}</h3>
          <p>${item.descripcion}</p>
        </div>
        <div class="product-footer">
          <span class="price">S/ ${Number(item.precio).toFixed(2)}</span>
          <button class="btn-mini" ${item.stock <= 0 ? 'disabled' : ''} data-add-id="${item.id}">
            ${item.stock > 0 ? '+ Agregar' : 'Agotado'}
          </button>
        </div>
      </article>`
      )
      .join('');

    grid.querySelectorAll('[data-add-id]').forEach((btn) => {
      btn.addEventListener('click', () => addToCart(Number(btn.dataset.addId)));
    });

    renderStockControls();
  } catch (err) {
    grid.innerHTML = `<p class="empty-state">No se pudo cargar la carta: ${err.message}</p>`;
  }
}

function addToCart(productId) {
  const prod = state.menu.find((p) => p.id === productId);
  if (!prod) return;
  const existing = state.cart.find((c) => c.productoId === productId);
  if (existing) {
    if (existing.cantidad >= prod.stock) {
      return showToast(`Solo hay ${prod.stock} unidades disponibles de ${prod.nombre}`, true);
    }
    existing.cantidad += 1;
  } else {
    state.cart.push({ productoId: prod.id, nombre: prod.nombre, precio: Number(prod.precio), cantidad: 1 });
  }
  renderCart();
}

function removeFromCart(productId) {
  state.cart = state.cart.filter((c) => c.productoId !== productId);
  renderCart();
}

function renderCart() {
  const container = document.getElementById('cart-items');
  const countEl = document.getElementById('cart-count');
  const totalEl = document.getElementById('cart-total');

  const totalItems = state.cart.reduce((acc, c) => acc + c.cantidad, 0);
  const totalPrice = state.cart.reduce((acc, c) => acc + c.precio * c.cantidad, 0);
  countEl.textContent = `${totalItems} ítem${totalItems === 1 ? '' : 's'}`;
  totalEl.textContent = `S/ ${totalPrice.toFixed(2)}`;

  if (state.cart.length === 0) {
    container.innerHTML = '<p class="empty-state">Selecciona una bebida o postre de la carta.</p>';
    return;
  }

  container.innerHTML = state.cart
    .map(
      (item) => `
      <div class="cart-row">
        <div>
          <strong>${item.nombre}</strong>
          <div class="muted">${item.cantidad} × S/ ${item.precio.toFixed(2)}</div>
        </div>
        <button class="btn-ghost" data-remove-id="${item.productoId}">✕</button>
      </div>`
    )
    .join('');

  container.querySelectorAll('[data-remove-id]').forEach((btn) => {
    btn.addEventListener('click', () => removeFromCart(Number(btn.dataset.removeId)));
  });
}

// Submit order (CU-03: ordenes-service -> menu-service -> SQS -> fidelidad-service)
document.getElementById('order-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (state.cart.length === 0) {
    return showToast('Agrega al menos una bebida o postre a tu pedido', true);
  }

  const clienteNombre = document.getElementById('order-name').value.trim();
  const clienteEmail = document.getElementById('order-email').value.trim();
  const personalizacion = document.getElementById('order-custom').value;
  const notas = document.getElementById('order-notes').value.trim();

  const btn = document.getElementById('btn-submit-order');
  btn.disabled = true;
  btn.textContent = 'Procesando pedido...';

  try {
    const created = await apiFetch('/api/ordenes', {
      method: 'POST',
      body: JSON.stringify({
        clienteNombre,
        clienteEmail,
        notas,
        items: state.cart.map((c) => ({
          productoId: c.productoId,
          cantidad: c.cantidad,
          personalizacion
        }))
      })
    });

    state.cart = [];
    state.currentClubEmail = clienteEmail.toLowerCase();
    document.getElementById('club-email-input').value = state.currentClubEmail;
    renderCart();
    loadMenu();
    showToast(
      `¡Orden #${created.id} confirmada! +${created.puntosEstimados} pts enviados vía ${created.eventChannel}.`
    );
  } catch (err) {
    showToast(err.message, true);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Confirmar Pedido';
  }
});

// Barista: orders list & state updates (CU-04)
async function loadOrders() {
  const list = document.getElementById('orders-list');
  try {
    const data = await apiFetch('/api/ordenes');
    const ordenes = data.ordenes || [];
    if (ordenes.length === 0) {
      list.innerHTML = '<p class="empty-state">Aún no hay órdenes registradas.</p>';
      return;
    }

    list.innerHTML = ordenes
      .map(
        (o) => `
      <div class="order-item">
        <div class="order-head">
          <strong>Orden #${o.id} · ${o.cliente_nombre}</strong>
          <span class="status-pill">${o.estado}</span>
        </div>
        <div class="order-meta">
          ${o.cliente_email} · Total: <strong>S/ ${Number(o.total).toFixed(2)}</strong> · Evento fidelidad: ${o.evento_sqs_enviado ? 'Enviado' : 'Pendiente'}
        </div>
        <div class="muted">
          ${(o.items || []).map((it) => `${it.cantidad}× ${it.producto_nombre} (${it.personalizacion})`).join(' · ')}
        </div>
        <div class="order-actions">
          ${['PREPARANDO', 'LISTO', 'ENTREGADO']
            .map(
              (st) =>
                `<button class="btn-mini" data-order-id="${o.id}" data-next-state="${st}">${st}</button>`
            )
            .join('')}
        </div>
      </div>`
      )
      .join('');

    list.querySelectorAll('[data-order-id]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          await apiFetch(`/api/ordenes/${btn.dataset.orderId}/estado`, {
            method: 'PATCH',
            body: JSON.stringify({ estado: btn.dataset.nextState })
          });
          showToast(`Orden #${btn.dataset.orderId} actualizada a ${btn.dataset.nextState}`);
          loadOrders();
        } catch (err) {
          showToast(err.message, true);
        }
      });
    });
  } catch (err) {
    list.innerHTML = `<p class="empty-state">Error cargando órdenes: ${err.message}</p>`;
  }
}

// Barista: create new product (CU-02)
document.getElementById('new-product-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const created = await apiFetch('/api/menu', {
      method: 'POST',
      body: JSON.stringify({
        nombre: document.getElementById('prod-nombre').value,
        categoria: document.getElementById('prod-categoria').value,
        etiqueta: document.getElementById('prod-etiqueta').value,
        precio: Number(document.getElementById('prod-precio').value),
        stock: Number(document.getElementById('prod-stock').value),
        descripcion: document.getElementById('prod-desc').value
      })
    });
    e.target.reset();
    showToast(`Producto "${created.nombre}" agregado a la carta`);
    loadMenu();
  } catch (err) {
    showToast(err.message, true);
  }
});

function renderStockControls() {
  const el = document.getElementById('stock-controls');
  if (!el) return;
  el.innerHTML = state.menu
    .map(
      (p) => `
    <div class="stock-row">
      <span><strong>${p.nombre}</strong> (stock: ${p.stock})</span>
      <button class="btn-mini" data-restock-id="${p.id}">+5 stock</button>
    </div>`
    )
    .join('');

  el.querySelectorAll('[data-restock-id]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      try {
        await apiFetch(`/api/menu/${btn.dataset.restockId}/stock`, {
          method: 'PATCH',
          body: JSON.stringify({ delta: 5 })
        });
        showToast('Stock repuesto (+5)');
        loadMenu();
      } catch (err) {
        showToast(err.message, true);
      }
    });
  });
}

// Velvet Club (CU-05)
async function loadClubProfile(email) {
  try {
    const data = await apiFetch(`/api/fidelidad/${encodeURIComponent(email)}`);
    state.currentClubEmail = email.toLowerCase();
    document.getElementById('club-profile').classList.remove('hidden');
    document.getElementById('club-tier').textContent = data.nivel;
    document.getElementById('club-name').textContent = data.nombre;
    document.getElementById('club-email-display').textContent = data.email;
    document.getElementById('club-points').textContent = data.puntos_disponibles;

    const pct = Math.min(100, Math.round((data.puntos_disponibles / (data.costoRecompensa || 50)) * 100));
    document.getElementById('club-progress').style.width = `${pct}%`;
    document.getElementById('club-progress-label').textContent =
      `${data.puntos_disponibles} / ${data.costoRecompensa || 50} pts para tu bebida gratis`;
    document.getElementById('btn-redeem').disabled = !data.puedeCanjear;

    const movList = document.getElementById('club-movements');
    movList.innerHTML =
      (data.movimientos || []).length === 0
        ? '<li>Sin movimientos registrados aún.</li>'
        : data.movimientos
            .map((m) => `<li><strong>${m.puntos > 0 ? '+' : ''}${m.puntos} pts</strong> · ${m.descripcion} <em>(${m.origen})</em></li>`)
            .join('');

    const canjeList = document.getElementById('club-redemptions');
    canjeList.innerHTML =
      (data.canjes || []).length === 0
        ? '<li>Aún no has canjeado recompensas.</li>'
        : data.canjes
            .map((c) => `<li><strong>${c.codigo_cupon}</strong> · ${c.recompensa} (−${c.puntos_usados} pts)</li>`)
            .join('');
  } catch (err) {
    showToast(err.message, true);
  }
}

document.getElementById('club-search-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const email = document.getElementById('club-email-input').value.trim();
  if (email) loadClubProfile(email);
});

document.getElementById('btn-redeem').addEventListener('click', async () => {
  if (!state.currentClubEmail) return;
  try {
    const res = await apiFetch(`/api/fidelidad/${encodeURIComponent(state.currentClubEmail)}/canjear`, {
      method: 'POST',
      body: JSON.stringify({ recompensa: 'Ceremonial Oat Matcha Latte de Cortesía' })
    });
    showToast(`¡Cupón generado: ${res.canje.codigo_cupon}! Saldo restante: ${res.saldoRestante} pts`);
    loadClubProfile(state.currentClubEmail);
    loadClubMembers();
  } catch (err) {
    showToast(err.message, true);
  }
});

async function loadClubMembers() {
  const list = document.getElementById('members-list');
  try {
    const data = await apiFetch('/api/fidelidad');
    const miembros = data.miembros || [];
    if (miembros.length === 0) {
      list.innerHTML = '<p class="empty-state">Aún no hay miembros con pedidos registrados.</p>';
      return;
    }
    list.innerHTML = miembros
      .map(
        (m) => `
      <div class="order-item">
        <div class="order-head">
          <strong>${m.nombre}</strong>
          <span class="status-pill">${m.nivel} · ${m.puntos_disponibles} pts</span>
        </div>
        <div class="order-meta">${m.email} · Acumulado histórico: ${m.puntos_acumulados} pts</div>
      </div>`
      )
      .join('');
  } catch (err) {
    list.innerHTML = `<p class="empty-state">Error cargando miembros: ${err.message}</p>`;
  }
}

// Microservices health indicator in footer
async function checkHealth() {
  const checks = [
    { id: 'h-menu', label: 'menu', url: '/api/menu/health' },
    { id: 'h-ordenes', label: 'ordenes', url: '/api/ordenes/health' },
    { id: 'h-fidelidad', label: 'fidelidad', url: '/api/fidelidad/health' }
  ];
  for (const c of checks) {
    const el = document.getElementById(c.id);
    try {
      const data = await apiFetch(c.url);
      el.textContent = `${c.label}: ok (${data.version || 'v1'})`;
      el.className = 'health-dot ok';
    } catch {
      el.textContent = `${c.label}: offline`;
      el.className = 'health-dot err';
    }
  }
}

document.getElementById('btn-refresh-menu').addEventListener('click', loadMenu);
document.getElementById('btn-refresh-orders').addEventListener('click', loadOrders);
document.getElementById('btn-refresh-members').addEventListener('click', loadClubMembers);

loadMenu();
checkHealth();
