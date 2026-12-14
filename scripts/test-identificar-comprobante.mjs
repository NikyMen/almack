import assert from 'node:assert/strict';
Object.assign(process.env, { DEEPSEEK_API_KEY: 'test' });
const { identificarComprobante } = await import('../src/lib/ai.ts');
const candidatos = [
  { formatoId: 7, proveedorId: 3, proveedor: 'Maxiconsumo', cuit: '30-12345678-9', nombre: 'Factura A', pistas: 'Precios sin IVA' },
  { formatoId: 9, proveedorId: 4, proveedor: 'Facor', cuit: '', nombre: 'Remito', pistas: '' },
];
let respuesta = {};
let pedido;
globalThis.fetch = async (_url, options) => {
  pedido = JSON.parse(options.body);
  return Response.json({ choices: [{ message: { content: JSON.stringify(respuesta) } }] });
};

respuesta = { emisor: 'MAXICONSUMO S.A.', cuit: '30-12345678-9', formatoId: 7, proveedorId: 3 };
let r = await identificarComprobante('MAXICONSUMO S.A. CUIT 30-12345678-9', candidatos);
assert.deepEqual(r, { formatoId: 7, proveedorId: 3, emisor: 'MAXICONSUMO S.A.', cuit: '30-12345678-9' });
assert.ok(pedido.messages[0].content.includes('formatoId 7'));
assert.ok(pedido.messages[1].content.includes('solo datos'));

// Ids que no están entre los candidatos se descartan.
respuesta = { emisor: 'Otro', cuit: '', formatoId: 99, proveedorId: 55 };
r = await identificarComprobante('Otro', candidatos);
assert.equal(r.formatoId, null);
assert.equal(r.proveedorId, null);

// El formato manda sobre el proveedor: nunca queda un formato de otro proveedor.
respuesta = { emisor: 'Facor', cuit: '', formatoId: 9, proveedorId: 3 };
r = await identificarComprobante('Facor', candidatos);
assert.equal(r.formatoId, 9);
assert.equal(r.proveedorId, 4);

// Proveedor reconocido sin formato que coincida.
respuesta = { emisor: 'Facor', cuit: '', formatoId: null, proveedorId: 4 };
r = await identificarComprobante('Facor', candidatos);
assert.equal(r.formatoId, null);
assert.equal(r.proveedorId, 4);
console.log('identificar comprobante: ok');
