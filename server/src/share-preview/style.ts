/** The page's background in each scheme, which diagrams are drawn on so they blend in. */
export const PAGE_BACKGROUND = { light: '#fbfaf7', dark: '#191715' } as const

/** Diagrams: zoom radios before the frame they size, so the page needs no script to zoom. */
const DIAGRAM_STYLE = `
figure.diagram{position:relative;display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin:16px 0}
.diagram input{position:absolute;top:0;left:0;width:1px;height:1px;margin:0;opacity:0;pointer-events:none}
.diagram label,.diagram .full{border:1px solid var(--line);border-radius:10px;padding:4px 12px;font-size:13px;line-height:22px;color:var(--fg);text-decoration:none;cursor:pointer;user-select:none;-webkit-user-select:none}
.diagram input:checked+label{background:var(--code);border-color:var(--muted);font-weight:600}
.diagram input:focus-visible+label{outline:2px solid var(--link);outline-offset:1px}
.diagram .full{margin-left:auto}
.diagram .full.dark{display:none}
.diagram .frame{flex:1 1 100%;overflow:auto;max-height:85vh;border:1px solid var(--line);border-radius:10px}
.diagram img{display:block;margin:0 auto;max-width:100%;height:auto}
.diagram .z-1:checked~.frame img{width:var(--w);max-width:none}
.diagram .z-2:checked~.frame img{width:calc(var(--w) * 2);max-width:none}
@media (prefers-color-scheme:dark){.diagram .full.light{display:none}.diagram .full.dark{display:inline-block}}
`

/** The interface and reading faces of Seti's Calm look, from what the viewer has installed. */
const SANS = '"Instrument Sans Variable","Instrument Sans",ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif'
const SERIF = '"Source Serif 4 Variable","Source Serif 4",Georgia,ui-serif,serif'

/** The share page's only styles, in Seti's Calm palette: inline, light and dark, no script. */
export const SHARE_STYLE = `
:root{color-scheme:light dark;--bg:${PAGE_BACKGROUND.light};--fg:#25211b;--muted:#68625c;--line:#e1ddd8;--code:#f3f0eb;--link:#25211b;
--kw:oklch(0.5 0.2 310);--str:oklch(0.5 0.13 150);--lit:oklch(0.54 0.15 50);--fn:oklch(0.5 0.17 255);--add:#317a45;--del:#bd3933;
--page:#ffffff;--flag:#8d5e00}
@media (prefers-color-scheme:dark){:root{--bg:${PAGE_BACKGROUND.dark};--fg:#ebe7e2;--muted:#a5a19b;--line:#302d2b;--code:#110f0d;--link:#ebe7e2;
--kw:oklch(0.76 0.14 310);--str:oklch(0.78 0.13 150);--lit:oklch(0.8 0.12 60);--fn:oklch(0.76 0.12 245);--add:#76be86;--del:#ed756a;
--page:#ebe7e2;--flag:#e0b771}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--fg);font:14px/1.45 ${SANS}}
header{display:flex;align-items:center;gap:12px;height:36px;padding:0 4px 0 14px;border-bottom:1px solid var(--line);white-space:nowrap;font-size:12px;line-height:16px}
header h1{flex:0 1 auto;min-width:0;margin:0;overflow:hidden;text-overflow:ellipsis;font-size:14px;line-height:20px;font-weight:600}
header .info{flex:none;color:var(--muted)}
header .by{flex:none;margin-left:auto;color:var(--muted);font-size:12px}
header .acts{flex:none;display:flex;gap:4px}
header .act{display:flex;align-items:center;justify-content:center;width:40px;height:32px;border-radius:8px;color:var(--muted)}
header .act:hover{color:var(--fg);background:var(--code)}
header .act:focus-visible{outline:2px solid var(--fg);outline-offset:-2px;color:var(--fg)}
@media (max-width:719px){header .info{display:none}}
main{max-width:960px;margin:0 auto;padding:16px}
pre{background:var(--code);border:1px solid var(--line);border-radius:10px;padding:12px;overflow:auto;font:13px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace}
pre.text{white-space:pre}
code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:0.92em}
.md{overflow-wrap:anywhere;font:16.5px/1.625 ${SERIF}}
.md h1,.md h2,.md h3{font-family:${SERIF};font-weight:600;line-height:1.3}
.md h1{font-size:2rem}
.md h2{font-size:1.375rem}
.md h3{font-size:1.125rem}
.md img,img.file,img.out{max-width:100%;height:auto}
.md a{color:var(--link);text-decoration-color:var(--muted);text-underline-offset:2px}
.md table{border-collapse:collapse;display:block;overflow:auto}
.md th,.md td{border:1px solid var(--line);padding:4px 10px}
.md blockquote{margin:0;padding:0 12px;color:var(--muted);border-left:2px solid var(--line)}
.none,.caption{color:var(--muted)}
.caption{margin:0 0 12px;font-size:12px}
.notice{margin:0 0 12px;padding:8px 12px;border:1px solid var(--line);border-radius:10px;color:var(--muted);font-size:12px}
img.drawing{display:block;margin:0 auto 16px;background:var(--page);border-radius:4px}
pre.code{padding:8px 0;counter-reset:line}
pre.code code{display:block;min-width:max-content;font-size:inherit}
pre.code.wrap code{min-width:0}
pre.code .l{display:block;padding:0 12px 0 calc(var(--gut) + 12px);text-indent:calc(-1 * (var(--gut) + 12px));min-height:1.5em}
pre.code.wrap .l{white-space:pre-wrap;overflow-wrap:anywhere}
pre.code .l::before{counter-increment:line;content:counter(line);display:inline-block;width:var(--gut);margin-right:12px;padding-right:8px;text-indent:0;text-align:right;color:var(--muted);border-right:1px solid var(--line);user-select:none;-webkit-user-select:none}
.tok-keyword{color:var(--kw)}
.tok-string{color:var(--str)}
.tok-literal{color:var(--lit)}
.tok-function,.tok-meta{color:var(--fn)}
.tok-comment{color:var(--muted);font-style:italic}
.tok-inserted{color:var(--add)}
.tok-deleted{color:var(--del)}
.pages{display:flex;flex-direction:column;align-items:center;gap:20px}
figure.page{margin:0;width:100%;max-width:900px}
img.page{display:block;width:100%;height:auto;background:var(--page);border:1px solid var(--line);border-radius:2px;box-shadow:0 1px 3px #0002}
figure.page figcaption{text-align:center;color:var(--muted);font-size:12px;margin-top:4px;user-select:none;-webkit-user-select:none}
.sheet{position:relative}
.tl{position:absolute;inset:1px;overflow:hidden;container-type:size;font-size:1px;line-height:1;color:transparent;cursor:text;user-select:text;-webkit-user-select:text}
.tl span{position:absolute;white-space:pre;font-family:monospace;transform-origin:0 0}
.tl ::selection{color:transparent;background:color-mix(in srgb,var(--link) 35%,transparent)}
details{margin:16px 0;border:1px solid var(--line);border-radius:10px;padding:8px 12px}
details summary{cursor:pointer;font-weight:600}
details pre{margin:8px 0 0;white-space:pre-wrap;overflow-wrap:anywhere}
.table{max-width:100%;max-height:75vh;overflow:auto;border:1px solid var(--line);border-radius:10px}
.table table{border-collapse:separate;border-spacing:0;font-size:12px}
.table th,.table td{padding:4px 10px;border-right:1px solid var(--line);border-bottom:1px solid var(--line);white-space:pre;max-width:40ch;overflow:hidden;text-overflow:ellipsis;text-align:left;vertical-align:top}
.table thead th{position:sticky;top:0;background:var(--code);font-weight:600;z-index:1}
.table tbody tr:nth-child(even) td{background:color-mix(in srgb,var(--code) 50%,transparent)}
.table td.num{text-align:right;font-variant-numeric:tabular-nums}
.listing td.name{white-space:pre-wrap;overflow-wrap:anywhere;max-width:60ch}
.flag{color:var(--flag);font-size:11px;border:1px solid currentColor;border-radius:6px;padding:0 4px;margin-left:6px}
.notebook .cell{margin:0 0 16px}
.notebook .prompt{color:var(--muted);font:12px ui-monospace,SFMono-Regular,Menlo,monospace;margin-bottom:2px}
.notebook pre.out{background:transparent;border:0;border-left:3px solid var(--line);border-radius:0;margin:4px 0;padding:4px 12px;white-space:pre-wrap;overflow-wrap:anywhere}
.notebook pre.out.err{border-left-color:var(--del)}
.notebook img.out{display:block;margin:4px 0;background:var(--page)}
.player{display:flex;flex-direction:column;align-items:center;gap:12px}
video.media{display:block;width:100%;height:auto;max-height:80vh;background:#000;border-radius:10px}
audio.media{display:block;width:100%;max-width:640px}
img.poster{display:block;max-width:100%;height:auto;max-height:80vh;border-radius:10px;border:1px solid var(--line)}
${DIAGRAM_STYLE}`
