import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import fs from 'node:fs'
import path from 'node:path'
import { AREAS } from './src/areas.js'
import { WORKS_CASES } from './src/constants.js'
import { STATIC_META, SITE_URL, DEFAULT_OG_IMAGE } from './src/site-meta.js'

// コンテンツセキュリティポリシー。
// 外部は Google Analytics(gtag) と Web3Forms のみ許可し、それ以外は 'self' 中心で厳格化。
// style-src の 'unsafe-inline' はヒーロー透かしのインラインスタイル用。
const CSP = [
  "default-src 'self'",
  "script-src 'self' https://www.googletagmanager.com",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: https://www.google-analytics.com https://www.googletagmanager.com",
  "font-src 'self'",
  "connect-src 'self' https://api.web3forms.com https://www.google-analytics.com https://*.google-analytics.com https://*.analytics.google.com https://www.googletagmanager.com",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-src 'none'",
  'upgrade-insecure-requests',
].join('; ')

// CSP メタタグは本番ビルドの index.html にのみ注入する。
// （dev サーバーは HMR でインラインスクリプト/eval/WebSocket を使うため付与しない）
function injectCspMeta() {
  return {
    name: 'inject-csp-meta',
    apply: 'build',
    transformIndexHtml(html) {
      return html.replace(
        '<head>',
        `<head>\n    <meta http-equiv="Content-Security-Policy" content="${CSP}" />`,
      )
    },
  }
}

// sitemap.xml をビルド時に自動生成する。
// 固定ページ＋地域LP＋施工実績詳細＋ src/posts/*.md の全ブログ記事URLを収集するため、
// 記事・事例を追加しても自動反映される。ブログ記事は投稿日を <lastmod> に出力する。
function generateSitemap() {
  const SITE = 'https://lien-2020.com'
  const staticRoutes = [
    '/',
    '/strength',
    '/works',
    '/clients',
    '/diagnosis',
    '/services',
    '/maintenance',
    '/faq',
    '/partners',
    '/company',
    '/area',
    '/blog',
    '/contact',
    '/privacy',
    // 地域別ランディングページ（src/areas.js から自動生成）
    ...AREAS.map((a) => `/area/${a.slug}`),
    // 施工実績の詳細ページ（src/constants.js の WORKS_CASES から自動生成）
    ...Object.keys(WORKS_CASES).map((slug) => `/works/${slug}`),
  ]
  // YYYY-MM-DD 形式の日付だけを lastmod として採用（不正値は出力しない）。
  const toLastmod = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? v : '')
  const urlEntry = (loc, lastmod) =>
    `  <url>\n    <loc>${SITE}${loc}</loc>${
      lastmod ? `\n    <lastmod>${lastmod}</lastmod>` : ''
    }\n  </url>`
  return {
    name: 'generate-sitemap',
    apply: 'build',
    closeBundle() {
      let posts
      try {
        posts = fs
          .readdirSync(path.resolve('src/posts'))
          .filter((f) => f.endsWith('.md'))
          .map((f) => {
            const raw = fs
              .readFileSync(path.resolve('src/posts', f), 'utf8')
              .replace(/\r\n/g, '\n')
            const fm = raw.match(/^---\n([\s\S]*?)\n---/)
            const dm = fm && fm[1].match(/^date:\s*(.+)$/m)
            return {
              loc: `/blog/${f.replace(/\.md$/, '')}`,
              lastmod: toLastmod(dm ? dm[1].trim() : ''),
            }
          })
      } catch {
        posts = []
      }
      const body = [
        ...staticRoutes.map((u) => urlEntry(u, '')),
        ...posts.map((p) => urlEntry(p.loc, p.lastmod)),
      ].join('\n')
      const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>\n`
      fs.writeFileSync(path.resolve('dist/sitemap.xml'), xml)
    },
  }
}

// ルートごとの静的HTMLを生成し、正しい <title>・<meta description>・OGP を埋め込む。
// 純クライアントSPA（全ルートに index.html を配信）では、SNSクローラー等の
// JS非実行環境に静的HTMLしか届かないため、これによりページ別OGPを本当に効かせる。
function prerenderMeta() {
  const escAttr = (s) =>
    String(s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')

  // src/posts/*.md のフロントマターから記事メタを取得
  const readPostsMeta = () => {
    try {
      return fs
        .readdirSync(path.resolve('src/posts'))
        .filter((f) => f.endsWith('.md'))
        .map((f) => {
          const raw = fs
            .readFileSync(path.resolve('src/posts', f), 'utf8')
            .replace(/\r\n/g, '\n')
          const meta = {}
          const fm = raw.match(/^---\n([\s\S]*?)\n---/)
          if (fm) {
            fm[1].split('\n').forEach((line) => {
              const i = line.indexOf(':')
              if (i > 0) meta[line.slice(0, i).trim()] = line.slice(i + 1).trim()
            })
          }
          const slug = f.replace(/\.md$/, '')
          return {
            slug,
            title: meta.title || slug,
            excerpt: meta.excerpt || '',
            image: meta.image || '',
          }
        })
    } catch {
      return []
    }
  }

  const buildRouteMeta = () => {
    const routes = Object.entries(STATIC_META).map(([pathname, m]) => ({
      path: pathname,
      title: m.title,
      description: m.description,
      image: DEFAULT_OG_IMAGE,
      type: 'website',
    }))
    for (const p of readPostsMeta()) {
      routes.push({
        path: `/blog/${p.slug}`,
        title: `${p.title} | 株式会社LIEN`,
        description: p.excerpt,
        image: p.image ? `/${p.image}` : DEFAULT_OG_IMAGE,
        type: 'article',
      })
    }
    for (const a of AREAS) {
      routes.push({
        path: `/area/${a.slug}`,
        title: `${a.city}の外壁塗装・防水・雨漏り修理 | 株式会社LIEN`,
        description: a.metaDescription,
        image: DEFAULT_OG_IMAGE,
        type: 'website',
      })
    }
    for (const w of Object.values(WORKS_CASES)) {
      routes.push({
        path: `/works/${w.slug}`,
        title: `${w.label}｜施工実績｜株式会社LIEN`,
        description: w.summary,
        image: w.cover ? `/${w.cover}` : DEFAULT_OG_IMAGE,
        type: 'article',
      })
    }
    return routes
  }

  const renderHtml = (template, route) => {
    const url = `${SITE_URL}${route.path}`
    const title = escAttr(route.title)
    const desc = escAttr(route.description)
    const img = `${SITE_URL}${route.image}`
    let html = template
      .replace(/<title>[\s\S]*?<\/title>/, `<title>${title}</title>`)
      .replace(
        /<meta[^>]*name="description"[^>]*>/,
        `<meta name="description" content="${desc}" />`,
      )
      .replace(
        /<meta[^>]*property="og:title"[^>]*>/,
        `<meta property="og:title" content="${title}" />`,
      )
      .replace(
        /<meta[^>]*property="og:description"[^>]*>/,
        `<meta property="og:description" content="${desc}" />`,
      )
      .replace(
        /<meta[^>]*property="og:url"[^>]*>/,
        `<meta property="og:url" content="${url}" />`,
      )
      .replace(
        /<meta[^>]*property="og:type"[^>]*>/,
        `<meta property="og:type" content="${route.type}" />`,
      )
      .replace(
        /<meta[^>]*property="og:image"[^>]*>/,
        `<meta property="og:image" content="${img}" />`,
      )
      .replace(
        /<meta[^>]*name="twitter:title"[^>]*>/,
        `<meta name="twitter:title" content="${title}" />`,
      )
      .replace(
        /<meta[^>]*name="twitter:description"[^>]*>/,
        `<meta name="twitter:description" content="${desc}" />`,
      )
      .replace(
        /<meta[^>]*name="twitter:image"[^>]*>/,
        `<meta name="twitter:image" content="${img}" />`,
      )
    // canonical を注入
    html = html.replace(
      '</head>',
      `    <link rel="canonical" href="${url}" />\n  </head>`,
    )
    return html
  }

  return {
    name: 'prerender-meta',
    apply: 'build',
    closeBundle() {
      const distIndex = path.resolve('dist/index.html')
      let template
      try {
        template = fs.readFileSync(distIndex, 'utf8')
      } catch {
        return
      }
      for (const route of buildRouteMeta()) {
        const html = renderHtml(template, route)
        if (route.path === '/') {
          fs.writeFileSync(distIndex, html)
        } else {
          // フラットな <path>.html として出力（スラッシュなしURLで直接配信されるため、
          // 内部リンク・サイトマップ・canonical のスラッシュなし表記と一致する）。
          const filePath = path.resolve(
            'dist',
            `${route.path.replace(/^\//, '')}.html`,
          )
          fs.mkdirSync(path.dirname(filePath), { recursive: true })
          fs.writeFileSync(filePath, html)
        }
      }
    },
  }
}

// 旧URLの「canonical集約ページ」を生成する。
// GitHub Pages はサーバー側301に非対応。meta refresh / JS による自動リダイレクトは
// Google に「リダイレクト エラー」と判定されることがあるため、リダイレクトはせず、
// HTTP 200 で canonical（正規URL）を正規ページ（/company 等）に向けて SEO評価を集約する。
// 訪問者には会社概要への案内リンクを表示する（Google は「代替ページ(canonical)」として正常扱い）。
function generateLegacyAliases() {
  const ALIASES = {
    // 旧 /about は会社概要に統合（canonical で /company へ集約）
    '/about': { to: '/company', title: '会社概要｜株式会社LIEN' },
  }
  return {
    name: 'generate-legacy-aliases',
    apply: 'build',
    closeBundle() {
      for (const [from, { to, title }] of Object.entries(ALIASES)) {
        const html = `<!doctype html>
<html lang="ja">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${title}</title>
    <link rel="canonical" href="${SITE_URL}${to}" />
    <style>
      body{font-family:system-ui,-apple-system,"Hiragino Kaku Gothic ProN",sans-serif;max-width:600px;margin:0 auto;padding:18vh 24px;text-align:center;color:#0b192c;line-height:1.9;background:#f8f9fa}
      h1{font-size:20px;margin:0 0 12px}
      p{color:#52606d;margin:0 0 24px}
      a.btn{display:inline-block;background:#ff6b35;color:#fff;text-decoration:none;padding:12px 30px;border-radius:999px;font-weight:700}
    </style>
  </head>
  <body>
    <h1>会社概要ページへ移動しました</h1>
    <p>このページ（/about）は会社概要ページに統合されました。</p>
    <a class="btn" href="${to}">会社概要ページへ進む</a>
  </body>
</html>
`
        const filePath = path.resolve('dist', `${from.replace(/^\//, '')}.html`)
        fs.mkdirSync(path.dirname(filePath), { recursive: true })
        fs.writeFileSync(filePath, html)
      }
    },
  }
}

// 記事の「メタ情報だけ」（本文なし）を仮想モジュール virtual:posts-meta で提供する。
// 一覧・関連記事・カテゴリはこの軽量メタだけで動き、記事本文はメインバンドルに
// 同梱しない（本文は posts.js が必要時に動的 import する）。
function postsMetaPlugin() {
  const VIRTUAL = 'virtual:posts-meta'
  const RESOLVED = '\0' + VIRTUAL

  const readMeta = () => {
    let files
    try {
      files = fs
        .readdirSync(path.resolve('src/posts'))
        .filter((f) => f.endsWith('.md'))
    } catch {
      return []
    }
    return files
      .map((f) => {
        const raw = fs
          .readFileSync(path.resolve('src/posts', f), 'utf8')
          .replace(/\r\n/g, '\n')
        const meta = {}
        const fm = raw.match(/^---\n([\s\S]*?)\n---/)
        if (fm) {
          fm[1].split('\n').forEach((line) => {
            const i = line.indexOf(':')
            if (i > 0) meta[line.slice(0, i).trim()] = line.slice(i + 1).trim()
          })
        }
        const slug = f.replace(/\.md$/, '')
        return {
          slug,
          title: meta.title || slug,
          date: meta.date || '',
          category: meta.category || 'お知らせ',
          excerpt: meta.excerpt || '',
          image: meta.image || '',
        }
      })
      .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
  }

  return {
    name: 'posts-meta',
    resolveId(id) {
      if (id === VIRTUAL) return RESOLVED
    },
    load(id) {
      if (id === RESOLVED) {
        return `export const POSTS_META = ${JSON.stringify(readMeta())}`
      }
    },
    // 記事(.md)の追加・編集時に仮想モジュールを更新する（開発時のHMR）。
    handleHotUpdate(ctx) {
      if (/[\\/]posts[\\/].*\.md$/.test(ctx.file)) {
        const mod = ctx.server.moduleGraph.getModuleById(RESOLVED)
        if (mod) {
          ctx.server.moduleGraph.invalidateModule(mod)
          return [mod, ...ctx.modules]
        }
      }
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  base: '/',
  plugins: [
    react(),
    injectCspMeta(),
    generateSitemap(),
    prerenderMeta(),
    generateLegacyAliases(),
    postsMetaPlugin(),
  ],
})
