// 안경 화면(576x288)에 맞게 텍스트를 페이지로 나눈다.
// 폭 단위: 영문/숫자 1, 한글·한자 등 전각 문자 2.
// 시뮬레이터 측정 기준 한 줄 ≈ 70단위, 화면 ≈ 10줄. 여유를 두고 아래 값을 쓴다.
const LINE_UNITS = 64 // 한 줄에 들어가는 폭 단위 (보수적으로)
const BODY_LINES = 8 // 본문 줄 수 (하단 페이지 표시 1줄 + 여유)

function charUnits(ch: string): number {
  return (ch.codePointAt(0) ?? 0) > 0x2e80 ? 2 : 1
}

function units(s: string): number {
  let n = 0
  for (const ch of s) n += charUnits(ch)
  return n
}

/** 한 논리 줄을 화면 폭에 맞춰 표시 줄들로 자른다 (단어 단위, 너무 긴 단어는 글자 단위) */
function wrap(line: string): string[] {
  if (!line) return ['']
  const out: string[] = []
  let cur = ''
  let curU = 0
  for (const tok of line.split(/(\s+)/)) {
    if (!tok) continue
    const u = units(tok)
    if (curU + u <= LINE_UNITS) {
      cur += tok
      curU += u
      continue
    }
    if (cur.trim()) out.push(cur.trimEnd())
    cur = ''
    curU = 0
    if (!tok.trim()) continue
    if (u <= LINE_UNITS) {
      cur = tok
      curU = u
      continue
    }
    for (const ch of tok) {
      if (curU + charUnits(ch) > LINE_UNITS) {
        out.push(cur)
        cur = ''
        curU = 0
      }
      cur += ch
      curU += charUnits(ch)
    }
  }
  if (cur.trim()) out.push(cur.trimEnd())
  return out.length ? out : ['']
}

export function paginate(text: string, bodyLines = BODY_LINES): string[] {
  const pages: string[][] = []
  let page: string[] = []

  for (const line of text.replace(/\r/g, '').trim().split('\n')) {
    const rows = wrap(line)
    // 한 논리 줄(예: 메뉴 항목)이 페이지 경계에서 잘리지 않도록 통째로 다음 페이지로 넘긴다
    if (page.length && page.length + rows.length > bodyLines && rows.length <= bodyLines) {
      pages.push(page)
      page = []
    }
    for (const row of rows) {
      if (page.length >= bodyLines) {
        pages.push(page)
        page = []
      }
      if (!page.length && !row.trim()) continue // 페이지 첫 줄의 빈 줄은 버림
      page.push(row)
    }
  }
  if (page.length) pages.push(page)
  const result = pages.map(p => p.join('\n').trim()).filter(Boolean)
  return result.length ? result : ['(빈 응답)']
}
