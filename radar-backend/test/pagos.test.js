const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const pagos = require('../routes/pagos');
const cfg = { organizacion_id: 9, periodos_habilitados: [2026, 2027], monto_maximo_bs: '5000.00' };
async function pedir({rol='admin',ruta='/estado',method='GET',body,db,habilitado=false,confirmacion='9:5000:2026,2027'}={}) {
 const antes=process.env.BCP_BORRADORES_HABILITADOS;
 if(habilitado)process.env.BCP_BORRADORES_HABILITADOS='true';else delete process.env.BCP_BORRADORES_HABILITADOS;
 const confirmacionAnterior = process.env.BCP_CONFIGURACION_CONFIRMADA;
 process.env.BCP_CONFIGURACION_CONFIRMADA = confirmacion;
 const llamadas=[];
 const app=express();app.use(express.json());
 app.use((req,res,next)=>{req.rol=rol;req.db={query:async(sql,params)=>{llamadas.push({sql,params});return db?db(sql,params):{rows:sql.includes('bcp_configuracion')?[cfg]:[]}}};next()});
 app.use(pagos);const server=app.listen(0,'127.0.0.1');
 await new Promise(resolve=>server.once('listening',resolve));
 try {const r=await fetch('http://127.0.0.1:'+server.address().port+ruta,{method,headers:{'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});return {status:r.status,body:await r.json(),llamadas}}
 finally {if (confirmacionAnterior === undefined) delete process.env.BCP_CONFIGURACION_CONFIRMADA; else process.env.BCP_CONFIGURACION_CONFIRMADA = confirmacionAnterior; await new Promise(resolve=>server.close(resolve));if(antes===undefined)delete process.env.BCP_BORRADORES_HABILITADOS;else process.env.BCP_BORRADORES_HABILITADOS=antes}
}
test('pagos: lector y rol ausente no consultan datos',async()=>{for(const rol of ['lector',null]){const r=await pedir({rol});assert.equal(r.status,403);assert.equal(r.llamadas.length,0)}});
test('pagos: estado declara modo de prueba y escritura deshabilitada',async()=>{const r=await pedir();assert.equal(r.body.modo,'PRUEBAS');assert.equal(r.body.escritura_habilitada,false);assert.equal(r.body.pagos_reales_habilitados,false);assert.deepEqual(r.body.periodos_habilitados,[2026,2027])});
test('pagos: borradores bloqueados por defecto antes de tocar la base',async()=>{const r=await pedir({ruta:'/borradores',method:'POST',body:{registro_id:7,periodo:2026}});assert.equal(r.status,403);assert.equal(r.llamadas.length,0)});
test('pagos: rechaza periodo inválido sin consultar la base',async()=>{const r=await pedir({ruta:'/candidatos?periodo=2030'});assert.equal(r.status,400);assert.equal(r.llamadas.length,0)});
test('pagos: cobrador consulta candidatos con periodo parametrizado',async()=>{const r=await pedir({rol:'cobrador',ruta:'/candidatos?periodo=2027',db:async(sql)=>({rows:sql.includes('count(*)')?[{n:1}]:[{registro_id:7}]})});assert.equal(r.status,200);assert.equal(r.body.total,1);assert.ok(r.llamadas.every(x=>x.params[0]===2027))});
test('pagos: valida identificadores antes de crear un borrador',async()=>{const r=await pedir({habilitado:true,ruta:'/borradores',method:'POST',body:{registro_id:'7;drop',periodo:2026}});assert.equal(r.status,400);assert.equal(r.llamadas.length,0)});
test('pagos: contrato inelegible no ejecuta función de escritura',async()=>{const r=await pedir({habilitado:true,ruta:'/borradores',method:'POST',body:{registro_id:7,periodo:2026}});assert.equal(r.status,422);assert.equal(r.llamadas.length,2)});
test('pagos: importe del navegador no llega a la función SQL (base simulada)',async()=>{const r=await pedir({habilitado:true,ruta:'/borradores',method:'POST',body:{registro_id:7,periodo:2026,monto_bs:0.01},db:async(sql)=>({rows:sql.includes('bcp_configuracion')?[cfg]:sql.includes('crear_borrador')?[{id:'orden-prueba'}]:sql.includes('v_bcp_candidatos')?[{registro_id:7}]:[{id:'orden-prueba',monto_bs:100,estado:'BORRADOR',modo:'PRUEBAS'}]})});assert.equal(r.status,201);assert.deepEqual(r.llamadas[2].params,['7',2026]);assert.equal(r.body.orden.monto_bs,100)});
test('pagos: duplicados devuelven 409 con mensaje seguro',async()=>{const r=await pedir({habilitado:true,ruta:'/borradores',method:'POST',body:{registro_id:7,periodo:2026},db:async(sql)=>{if(sql.includes('crear_borrador'))throw Object.assign(Error('secreto interno'),{code:'23505'});return {rows:sql.includes('bcp_configuracion')?[cfg]:[{registro_id:7}]}}});assert.equal(r.status,409);assert.ok(!JSON.stringify(r.body).includes('secreto'))});
test('pagos: errores SQL internos no se revelan',async()=>{const r=await pedir({ruta:'/ordenes',db:async()=>{throw Object.assign(Error('secreto interno'),{code:'P0001'})}});assert.equal(r.status,422);assert.ok(!JSON.stringify(r.body).includes('secreto'))});

test('pagos: configuración ausente mantiene el bloqueo aun con env=true',async()=>{
 const r=await pedir({ruta:'/estado',habilitado:true,db:async()=>({rows:[]})});
 assert.equal(r.body.escritura_habilitada,false);
 assert.deepEqual(r.body.periodos_habilitados,[]);
 assert.equal(r.body.configuracion_pendiente,true);
});
test('pagos: organización no configurada impide POST antes de crear borrador',async()=>{
 const r=await pedir({ruta:'/borradores',method:'POST',habilitado:true,
 body:{registro_id:7,periodo:2026},db:async()=>({rows:[{...cfg,organizacion_id:null}]})});
 assert.equal(r.status,403);assert.equal(r.llamadas.length,1);
});
test('pagos: período fuera de configuración rechaza escritura',async()=>{
 const r=await pedir({ruta:'/borradores',method:'POST',habilitado:true,
 body:{registro_id:7,periodo:2028},db:async()=>({rows:[cfg]})});
 assert.equal(r.status,403);assert.equal(r.llamadas.length,1);
});
test('pagos: períodos posteriores se obtienen de la configuración, no del frontend',async()=>{
 const r=await pedir({ruta:'/estado',confirmacion:'9:5000:2027,2028',db:async()=>({rows:[{...cfg,periodos_habilitados:[2027,2028]}]})});
 assert.deepEqual(r.body.periodos_habilitados,[2027,2028]);
 assert.equal(r.body.configuracion_pendiente,false);
});
test('pagos: permite consultar 2028 si la vista SQL habilita ese período',async()=>{
 const r=await pedir({ruta:'/candidatos?periodo=2028',db:async(sql)=>({rows:sql.includes('count(*)')?[{n:0}]:[]})});
 assert.equal(r.status,200);assert.ok(r.llamadas.every(x=>x.params[0]===2028));
});
test('pagos: si falta migración 008 el estado falla cerrado',async()=>{
 const r=await pedir({ruta:'/estado',habilitado:true,db:async()=>{throw Object.assign(Error('no column'),{code:'42703'})}});
 assert.equal(r.status,200);assert.equal(r.body.escritura_habilitada,false);
 assert.equal(r.body.configuracion_pendiente,true);
});

test('pagos: configuración sin confirmar o modificada bloquea borradores', async () => {
  for (const confirmacion of ['', '9:100000:2026,2027', '9:5000:2026']) {
    const r = await pedir({ habilitado: true, confirmacion, ruta: '/borradores',
      method: 'POST', body: { registro_id: 7, periodo: 2026 } });
    assert.equal(r.status, 403);
    assert.equal(r.llamadas.length, 1);
  }
});