import { readFile, writeFile, rename } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'

const pagina = '145812602695267'
const url = new URL('https://graph.facebook.com/v27.0/' + pagina + '/posts')
url.searchParams.set(
  'fields',
  'id,message,created_time,full_picture,permalink_url,attachments{type,media,subattachments{type,media}}',
)
url.searchParams.set('limit', '25')

function foto(valor) {
  if (typeof valor !== 'string' || valor.length > 8192 || !URL.canParse(valor))
    return
  const u = new URL(valor)
  if (
    u.protocol === 'https:' &&
    u.hostname.endsWith('.fbcdn.net') &&
    !u.port &&
    !u.username &&
    !u.password &&
    !u.searchParams.has('access_token')
  )
    return u.href
}

function adjuntos(coleccion, album = true) {
  if (!Array.isArray(coleccion?.data)) return
  const data = []
  for (const item of coleccion.data.slice(0, 50)) {
    const src = foto(item?.media?.image?.src)
    if (item?.type === 'photo' && src)
      data.push({ type: 'photo', media: { image: { src } } })
    if (album && item?.type === 'album') {
      const subattachments = adjuntos(item.subattachments, false)
      if (subattachments) data.push({ type: 'album', subattachments })
    }
  }
  if (data.length) return { data }
}

export function normalizar(datos) {
  if (!Array.isArray(datos) || datos.length < 1 || datos.length > 25)
    throw new Error('datos')
  const filas = new Map()
  for (const item of datos) {
    if (
      typeof item?.id !== 'string' ||
      !item.id.startsWith(pagina + '_') ||
      !/^\d+_\d+$/.test(item.id) ||
      typeof item.created_time !== 'string' ||
      !Number.isFinite(Date.parse(item.created_time)) ||
      typeof item.permalink_url !== 'string' ||
      (item.message != null && typeof item.message !== 'string')
    )
      throw new Error('datos')
    const enlace = new URL(item.permalink_url)
    if (
      ![
        'https://www.facebook.com',
        'https://facebook.com',
        'https://m.facebook.com',
      ].includes(enlace.origin) ||
      enlace.username ||
      enlace.password ||
      !/^\/(?:(?:686939690652511|145812602695267|aimecuador)\/(?:posts|videos|photos)|reel)\/[\w.-]+\/?$/i.test(
        enlace.pathname,
      )
    )
      throw new Error('enlace')
    filas.set(item.id, {
      id: item.id,
      created_time: item.created_time,
      permalink_url:
        'https://www.facebook.com' + enlace.pathname.replace(/\/$/, ''),
      message: item.message?.trim().slice(0, 6000),
      full_picture: foto(item.full_picture),
      attachments: adjuntos(item.attachments),
    })
  }
  return [...filas.values()].sort(
    (a, b) => Date.parse(b.created_time) - Date.parse(a.created_time),
  )
}

export async function consultar(token, solicitar = fetch) {
  if (!token?.trim()) throw new Error('sin_credencial')
  const respuesta = await solicitar(url.href, {
    redirect: 'error',
    signal: AbortSignal.timeout(20000),
    headers: {
      Authorization: 'Bearer ' + token.trim(),
      Accept: 'application/json',
    },
  })
  const json = await respuesta.json()
  if (!respuesta.ok || json?.error) {
    const codigo = json?.error?.code
    if (codigo === 190) throw new Error('sesion')
    if ([10, 200].includes(codigo)) throw new Error('permisos')
    throw new Error('respuesta')
  }
  const contenido = JSON.stringify(normalizar(json?.data), null, 2) + '\n'
  if (
    Buffer.byteLength(contenido) > 2000000 ||
    contenido.includes(token.trim()) ||
    /access_token\s*=/i.test(contenido)
  )
    throw new Error('datos')
  return contenido
}

export async function actualizar(archivo, token, solicitar) {
  const nuevo = await consultar(token, solicitar)
  if (nuevo === (await readFile(archivo, 'utf8'))) return false
  await writeFile(archivo + '.tmp', nuevo, { flag: 'wx' })
  await rename(archivo + '.tmp', archivo)
  return true
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    const cambio = await actualizar(
      'posts.json',
      process.env.FACEBOOK_PAGE_TOKEN,
    )
    console.log(cambio ? 'Copia de noticias actualizada.' : 'Sin cambios.')
  } catch (error) {
    // Los mensajes originales de Meta pueden contener información privada.
    const mensajes = new Map([
      ['sin_credencial', 'Falta la credencial de lectura de la página.'],
      [
        'sesion',
        'Meta invalidó la sesión. Renovar la credencial de la página.',
      ],
      ['permisos', 'Revisar los permisos de lectura de la página.'],
    ])
    console.error(
      mensajes.get(error.message) ??
        'No se recibió una respuesta válida de la página de AIME. Se conserva la copia anterior.',
    )
    process.exitCode = 1
  }
}
