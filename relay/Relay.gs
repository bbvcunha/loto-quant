/**
 * RELAY LOTO-QUANT — ponte entre o Supabase e a API da Caixa.
 * A Caixa bloqueia servidores de nuvem (AWS); os servidores do Google passam.
 * Este arquivo NÃO precisa ser alterado de novo: toda a lógica vive no Supabase.
 *
 * Ações (GET):
 *   ?token=...&action=caixa&paths=megasena,megasena/3073,quina/7150
 *   ?token=...&action=sheet&name=mega-sena&offset=0&limit=5000
 */
const RELAY_TOKEN = 'DEFINIR_NO_APPS_SCRIPT'; // token real: só no Apps Script e em private.config
const RELAY_HOSTS = ['servicebus3', 'servicebus2'];

function doGet(e) {
  const p = (e && e.parameter) || {};
  if (p.token !== RELAY_TOKEN) return relayJson_({ error: 'unauthorized' });
  try {
    if (p.action === 'caixa') return relayJson_(relayCaixa_(String(p.paths || '')));
    if (p.action === 'sheet') return relayJson_(relaySheet_(String(p.name || ''), Number(p.offset || 0), Number(p.limit || 5000)));
    if (p.action === 'ping') return relayJson_({ ok: true, at: new Date().toISOString() });
    return relayJson_({ error: 'unknown action' });
  } catch (err) {
    return relayJson_({ error: String(err) });
  }
}

function relayCaixa_(pathsParam) {
  const paths = pathsParam.split(',').map(function (s) { return s.trim(); }).filter(String).slice(0, 60);
  paths.forEach(function (path) {
    if (!/^[a-z]+(\/\d+)?$/.test(path)) throw new Error('caminho inválido: ' + path);
  });
  const out = {};
  let pending = paths.slice();
  RELAY_HOSTS.forEach(function (host) {
    if (!pending.length) return;
    const reqs = pending.map(function (path) {
      return {
        url: 'https://' + host + '.caixa.gov.br/portaldeloterias/api/' + path,
        muteHttpExceptions: true,
        headers: { accept: 'application/json' }
      };
    });
    const resps = UrlFetchApp.fetchAll(reqs);
    const next = [];
    resps.forEach(function (r, i) {
      const code = r.getResponseCode();
      if (code === 200) {
        try { out[pending[i]] = { status: 200, data: JSON.parse(r.getContentText()) }; }
        catch (e) { out[pending[i]] = { status: 502, error: 'json inválido' }; next.push(pending[i]); }
      } else {
        out[pending[i]] = { status: code };
        next.push(pending[i]);
      }
    });
    pending = next;
  });
  return { results: out };
}

function relaySheet_(name, offset, limit) {
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);
  if (!sh) throw new Error('aba não encontrada: ' + name);
  const values = sh.getDataRange().getDisplayValues();
  const header = values[0];
  const rows = values.slice(1 + offset, 1 + offset + limit);
  return { header: header, total: values.length - 1, offset: offset, rows: rows };
}

function relayJson_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
