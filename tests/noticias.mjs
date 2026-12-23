import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { actualizar, consultar, normalizar } from '../scripts/noticias.mjs'

const clave = 'ejemplo-local-no-valido'
const fila = (d) => ({
  id: '145812602695267_' + d,
  created_time: '2026-09-0' + d + 'T15:00:00+0000',
  permalink_url: 'https://www.facebook.com/686939690652511/posts/' + d,
  message: 'Nota ' + d,
})
const respuesta = (datos) => async () => Response.json(datos)
test('Se pide solo la página de AIME y se omiten credenciales y paginación del resultado', async () => {
  const contenido = await consultar(clave, async (url, opciones) => {
    assert.equal(new URL(url).pathname, '/v27.0/145812602695267/posts')
    assert.equal(url.includes(clave), false)
    assert.equal(opciones.headers.Authorization, 'Bearer ' + clave)
    assert.equal(opciones.redirect, 'error')
    return Response.json({
      data: [fila(1), { ...fila(3), interno: clave }, fila(2), fila(3)],
      paging: { next: clave },
    })
  })
  assert.deepEqual(
    JSON.parse(contenido).map((x) => x.message),
    ['Nota 3', 'Nota 2', 'Nota 1'],
  )
  assert.ok(!contenido.includes(clave))
})
test('Una respuesta errónea, vacía o ajena conserva la última copia', async (t) => {
  const carpeta = await mkdtemp(join(tmpdir(), 'noticias-aime-'))
  t.after(() => rm(carpeta, { recursive: true, force: true }))
  const archivo = join(carpeta, 'posts.json')
  await writeFile(archivo, 'anterior')
  for (const datos of [
    { error: { code: 190, error_subcode: 460, message: clave } },
    { error: { code: 200 } },
    { data: [] },
    { data: [{ ...fila(1), id: '20_1' }] },
    { data: [{ ...fila(1), message: clave }] },
    { data: [{ ...fila(1), permalink_url: 'https://example.org/' }] },
  ]) {
    await assert.rejects(
      actualizar(archivo, clave, respuesta(datos)),
      (e) => !e.message.includes(clave),
    )
    assert.equal(await readFile(archivo, 'utf8'), 'anterior')
  }
  await assert.rejects(consultar('', respuesta({})), /sin_credencial/)
  const datos = respuesta({ data: [fila(1)] })
  assert.equal(await actualizar(archivo, clave, datos), true)
  assert.equal(await actualizar(archivo, clave, datos), false)
})
test('La galería conserva únicamente las imágenes de Meta', () => {
  const imagen = 'https://scontent.xx.fbcdn.net/foto.jpg'
  const foto = (src) => ({ type: 'photo', media: { image: { src } } })
  const [post] = normalizar([
    {
      ...fila(1),
      full_picture: 'https://example.org/no',
      attachments: { data: [foto(imagen), foto('https://example.org/no')] },
    },
  ])
  assert.equal(post.full_picture, undefined)
  assert.deepEqual(post.attachments.data, [foto(imagen)])
})
