#!/usr/bin/env node
// 电台回归测试（常驻）：拆分/重构后跑一遍，验证电台核心链路没被拆坏。
//   node tests/e2e/radio.mjs
// 覆盖：个人电台慢路径锚点 / Thompson 老虎机学习 / 主题选择面板 / 场景心情主题选项 /
//       不喜欢面板 + 撤销 / 我的电台口味面板 / 全部清空 / 无页面错误。
// 只做可逆操作，结束时撤销并清空口味记录。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { chromium } from 'playwright-core'

const BASE_URL = process.env.ANYLISTEN_URL || 'https://music.theuncleyi.com'
const PASSWORD = process.env.ANYLISTEN_PASSWORD || readPasswordFile()

function readPasswordFile() {
  const file = path.join(os.homedir(), '.anylisten-e2e-password')
  try {
    return fs.readFileSync(file, 'utf8').trim()
  } catch {
    return ''
  }
}

let failed = 0
const assert = (cond, msg) => {
  if (cond) {
    console.log(`  ✓ ${msg}`)
  } else {
    failed++
    console.log(`  ✗ ${msg}`)
  }
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function main() {
  if (!PASSWORD) {
    console.error('缺少登录密码：请设置 ANYLISTEN_PASSWORD 或写入 ~/.anylisten-e2e-password')
    process.exit(2)
  }
  const browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: ['--no-proxy-server', '--disable-quic', '--autoplay-policy=no-user-gesture-required', '--mute-audio'],
  })
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 })
  const page = await ctx.newPage()
  const pageErrors = []
  const radioLogs = []
  page.on('pageerror', (err) => pageErrors.push(err.message))
  page.on('console', (msg) => {
    const text = msg.text()
    if (
      text.includes('[radio] anchor query') ||
      text.includes('[radio] queries') ||
      text.includes('[radio] theme brain') ||
      text.includes('[radio] heartbeat brain') ||
      text.includes('[radio] build done')
    ) {
      radioLogs.push(text)
    }
  })

  const ensureLogin = async () => {
    await page.waitForFunction(
      () => !!document.querySelector('input[type="password"]') || !!document.querySelector('.radio-fab'),
      undefined,
      { timeout: 45000 }
    )
    if (await page.locator('input[type="password"]').count()) {
      await page.fill('input[type="password"]', PASSWORD)
      await page.keyboard.press('Enter')
    }
    await page.waitForSelector('.radio-fab', { timeout: 30000 })
    await page.waitForTimeout(700)
    await page.addStyleTag({ content: '.download-toasts{display:none !important}' })
    // 手机端打开会自动进入电台：等它出现并退出（最多等 40 秒，未出现则继续），保证后续按原流程手动开始
    const deadline = Date.now() + 40000
    while (Date.now() < deadline) {
      if (await page.locator('.radio-page').count()) {
        await page.click('.radio-page .exit-btn')
        await page.waitForFunction(() => !document.querySelector('.radio-page'), undefined, { timeout: 10000 })
        await page.waitForTimeout(400)
        break
      }
      await sleep(300)
    }
  }
  const waitIdle = async (timeout = 240000) => {
    await page.waitForFunction(() => !document.querySelector('.building-box'), undefined, { timeout })
    await page.waitForFunction(() => (document.querySelector('.info .name')?.textContent?.trim() ?? '').length > 0, undefined, {
      timeout: 60000,
    })
    await page.waitForTimeout(400)
    await dismissSkipPromptBar()
  }
  const getSong = () =>
    page.evaluate(() => ({
      name: document.querySelector('.info .name')?.textContent?.trim() ?? '',
      singer: document.querySelector('.info .singer')?.textContent?.trim() ?? '',
      time: document.querySelector('.info .time')?.textContent?.trim() ?? '',
    }))
  const waitProgress = async () => {
    const start = Date.now()
    while (Date.now() - start < 25000) {
      const { time } = await getSong()
      // 要求总时长也已知：recordSongOutcome 在 maxPlayTime=0 时返回 ignored，老虎机不会落盘
      const m = time.match(/^(\d+):(\d+)\s*\/\s*(\d+):(\d+)/)
      const sec = m ? parseInt(m[1], 10) * 60 + parseInt(m[2], 10) : 0
      const max = m ? parseInt(m[3], 10) * 60 + parseInt(m[4], 10) : 0
      if (sec >= 2 && max > 0) return sec
      await sleep(500)
    }
    return 0
  }
  const UNDO_BAR = '.undo-bar:not(.skip-prompt-bar)'
  const dismissSkipPromptBar = async () => {
    const btn = page.locator('.skip-prompt-bar .undo-dismiss')
    if (await btn.count()) await btn.first().click().catch(() => {})
  }
  const openSheet = async () => {
    await dismissSkipPromptBar()
    await page.click('.dislike-btn', { button: 'right' })
    await page.waitForSelector('.dislike-sheet .sheet-opt', { timeout: 5000 })
  }
  const waitUndoBar = async (txt, timeout = 10000) => {
    await page.waitForFunction(
      (t) => (document.querySelector('.undo-bar:not(.skip-prompt-bar) .undo-text')?.textContent ?? '').includes(t),
      txt,
      { timeout }
    )
    return page.evaluate(() => document.querySelector('.undo-bar:not(.skip-prompt-bar) .undo-text')?.textContent?.trim() ?? '')
  }
  const waitLog = async (needle, timeout = 30000) => {
    const start = Date.now()
    while (Date.now() - start < timeout) {
      if (radioLogs.some((l) => l.includes(needle))) return true
      await sleep(300)
    }
    return false
  }

  try {
    console.log(`\nRadio regression against ${BASE_URL}`)
    await page.goto(BASE_URL, { waitUntil: 'domcontentloaded', timeout: 45000 })
    await ensureLogin()

    // 1. 个人电台：慢路径（把候选池全部标记为近期已听后刷新，逼出搜索路径）+ 最近爱听锚点
    await page.click('.radio-fab')
    await page.waitForSelector('.radio-page', { timeout: 20000 })
    await page.waitForTimeout(600)
    if (await page.locator('.building-box').count()) await waitIdle()
    const readPoolCount = () =>
      page.evaluate(() => {
        try {
          return (JSON.parse(localStorage.getItem('radioCandidatePool2') ?? '{}').songs ?? []).length
        } catch {
          return 0
        }
      })
    // 候选池可能异步写入（云端合并），最多等 15 秒再决定是否用「全部标记已听」逼出慢路径
    let poolCount = 0
    for (let i = 0; i < 30; i++) {
      poolCount = await readPoolCount()
      if (poolCount >= 6) break
      await sleep(500)
    }
    if (poolCount >= 6) {
      await page.evaluate(() => {
        const pool = JSON.parse(localStorage.getItem('radioCandidatePool2') ?? '{}').songs ?? []
        const norm = (s) => String(s ?? '').trim().toLowerCase()
        const recent = {}
        for (const song of pool) {
          if (!song?.name || !song?.singer) continue
          const singers = song.singer
            .split(/[、,，&/／;；]+/)
            .map((s) => norm(s))
            .filter(Boolean)
            .sort()
            .join('|')
          recent[`${norm(song.name)}::${singers}`] = Date.now()
        }
        localStorage.setItem('radioRecentPlayed', JSON.stringify(recent))
      })
      await page.reload({ waitUntil: 'domcontentloaded' })
      await ensureLogin()
      await page.click('.radio-fab')
      await page.waitForSelector('.radio-page', { timeout: 20000 })
      await page.waitForTimeout(600)
      if (await page.locator('.building-box').count()) await waitIdle()
    }
    const slowQueries = await waitLog('[radio] queries', 40000)
    const anchorLogged = await waitLog('[radio] anchor query', 15000)
    assert(slowQueries || anchorLogged, '个人电台查询构建正常（慢路径 / 后台刷新）')
    assert(anchorLogged, '个人电台命中「最近爱听锚点」')
    if (await page.locator('.building-box').count()) await waitIdle()
    // 确认存在下一首待播（快速通道首批可能只有 1 首，后台会补货；实在没有就点「换一批」）
    const readUpcoming = () =>
      page.evaluate(() => {
        const txt = document.querySelector('.extra-links .extra-link')?.textContent ?? ''
        const m = txt.match(/待播\s*(\d+)/)
        return m ? parseInt(m[1], 10) : -1
      })
    let upcoming = 0
    for (let i = 0; i < 50; i++) {
      upcoming = await readUpcoming()
      if (upcoming > 0) break
      await sleep(500)
    }
    if (upcoming <= 0) {
      await page.locator('.extra-links .extra-link', { hasText: '换一批' }).click()
      await sleep(1200)
      if (await page.locator('.building-box').count()) await waitIdle()
      upcoming = await readUpcoming()
    }
    assert(upcoming > 0, `个人电台有待播可切歌（待播 ${upcoming} 首）`)

    // 2. Thompson 老虎机：播 2 秒后快跳，检查 radioBanditV1 落盘
    let playedSec = await waitProgress()
    for (let attempt = 0; attempt < 2 && playedSec < 2; attempt++) {
      // 首曲流加载慢没起播 / 时长未知：切一首再等起播，避免拿无效样本误判
      await page.locator('.dock .actions button.act-btn').last().click()
      await sleep(1500)
      await waitIdle()
      playedSec = await waitProgress()
    }
    const beforeSkip = await getSong()
    await page.locator('.dock .actions button.act-btn').last().click()
    for (let i = 0; i < 40; i++) {
      await sleep(500)
      const cur = await getSong()
      if (cur.name && (cur.name !== beforeSkip.name || cur.singer !== beforeSkip.singer)) break
    }
    await sleep(1200)
    const bandit = await page.evaluate(() => {
      try {
        return JSON.parse(localStorage.getItem('radioBanditV1') ?? 'null')
      } catch {
        return null
      }
    })
    const hasBandit = !!bandit && (Object.keys(bandit.artists ?? {}).length > 0 || Object.keys(bandit.styles ?? {}).length > 0)
    assert(hasBandit, '快跳后 Thompson 采样数据已记录')

    // 2.5 心动模式：以当前歌为线索走心动查询分支，再退出回个人电台
    await page.locator('.heartbeat-chip', { hasText: '心动模式' }).first().click()
    await page.waitForSelector('.radio-page.heartbeat-page', { timeout: 10000 })
    assert(await page.locator('.heartbeat-clue-pill').count() > 0, '心动模式进入并显示线索胶囊')
    assert(await waitLog('[radio] heartbeat brain', 60000), '心动模式查询构建正常')
    await waitIdle(240000)
    await page.click('.hb-mini')
    await page.waitForFunction(() => !document.querySelector('.radio-page.heartbeat-page'), undefined, { timeout: 10000 })
    await waitIdle(240000)
    assert(true, '退出心动模式回到个人电台')

    // 3. 主题选择面板（曲风 12 项）+ 进入古风
    const triggers = await page.locator('.theme-row .theme-trigger').count()
    assert(triggers === 3, '入口为 曲风/场景/心情 三个触发器')
    await page.locator('.theme-row .theme-trigger').nth(0).click()
    await page.waitForSelector('.theme-panel .theme-option', { timeout: 5000 })
    const styleOpts = await page.evaluate(() => [...document.querySelectorAll('.theme-panel .theme-option')].map((e) => e.textContent.trim()))
    assert(styleOpts.length === 12 && styleOpts.includes('日语') && styleOpts.includes('韩语'), '曲风面板 12 项（日语/韩语独立）')
    await page.click('.theme-panel .theme-option:has-text("古风")')
    await page.waitForFunction(() => document.querySelector('.scene-pill')?.textContent?.includes('古风'), undefined, {
      timeout: 15000,
    })
    await waitIdle()
    assert(true, '进入 曲风电台 · 古风')
    assert(radioLogs.some((l) => l.includes('[radio] theme brain') && l.includes('guofeng')), '曲风电台走主题查询')

    // 4. 曲风电台里的不喜欢面板：6 项（含「不想听这个曲风」）+ 快速不喜欢 + 撤销
    await openSheet()
    const styleTitles = await page.evaluate(() => [...document.querySelectorAll('.dislike-sheet .sheet-opt-title')].map((e) => e.textContent.trim()))
    assert(styleTitles.length === 6 && styleTitles.includes('不想听这个曲风'), '曲风电台里保留「不想听这个曲风」选项')
    await page.click('.dislike-sheet .sheet-opt:has-text("不喜欢这首歌")')
    const undoText = await waitUndoBar('已记录：少推《')
    assert(undoText.includes('已记录'), '快速/直接不喜欢显示撤销条')
    await page.click(`${UNDO_BAR} .undo-btn`)
    await page.waitForSelector(UNDO_BAR, { state: 'detached', timeout: 5000 })
    await sleep(300)
    // 不想听这个曲风（曲风反馈 + 会话内拒绝 + 老虎机记失败）
    await openSheet()
    await page.click('.dislike-sheet .sheet-opt:has-text("不想听这个曲风")')
    const styleUndoText = await waitUndoBar('少听这类曲风')
    assert(styleUndoText.includes('少听这类曲风'), '曲风不喜欢生效并显示撤销条')
    await page.click(`${UNDO_BAR} .undo-btn`)
    await page.waitForSelector(UNDO_BAR, { state: 'detached', timeout: 5000 })
    await sleep(300)

    // 5. 心情电台（治愈）：面板变为「不想听这类主题」→ 退出主题 → 撤销重进
    await page.locator('.theme-row .theme-trigger').nth(2).click()
    await page.waitForSelector('.theme-panel .theme-option', { timeout: 5000 })
    await page.click('.theme-panel .theme-option:has-text("治愈")')
    await page.waitForFunction(() => document.querySelector('.scene-pill')?.textContent?.includes('心情电台'), undefined, {
      timeout: 15000,
    })
    await waitIdle()
    await openSheet()
    const moodTitles = await page.evaluate(() => [...document.querySelectorAll('.dislike-sheet .sheet-opt-title')].map((e) => e.textContent.trim()))
    assert(moodTitles.includes('不想听这类主题') && !moodTitles.includes('不想听这个曲风'), '场景/心情主题显示「不想听这类主题」')
    await page.click('.dislike-sheet .sheet-opt:has-text("不想听这类主题")')
    const exitText = await waitUndoBar('已退出')
    assert(exitText.includes('治愈'), '提示已退出「治愈」主题')
    await page.waitForFunction(() => !document.querySelector('.scene-pill') && !document.querySelector('.mood-pill'), undefined, {
      timeout: 10000,
    })
    // 撤销条 8 秒自动消失：退出主题会触发个人电台重建，不能等重建完再点撤销
    await page.click(`${UNDO_BAR} .undo-btn`)
    await page.waitForFunction(
      () => document.querySelector('.scene-pill')?.textContent?.includes('心情电台'),
      undefined,
      { timeout: 15000 }
    )
    await waitIdle()
    assert(true, '撤销后重新进入 心情电台')

    // 6. 我的电台口味面板：打开 → 全部清空
    await openSheet()
    await page.click('.dislike-sheet .taste-link')
    await page.waitForSelector('.taste-panel .taste-heading', { timeout: 5000 })
    await page.click('.taste-panel .panel-action:has-text("全部清空")')
    await page.waitForFunction(
      () => [...document.querySelectorAll('.taste-panel .taste-heading')].every((el) => /（0）/.test(el.textContent ?? '')),
      undefined,
      { timeout: 8000 }
    )
    await page.click('.taste-panel .panel-close')
    assert(true, '口味面板：全部清空成功')

    // 7. 退出主题电台回到普通电台
    await page.click('.theme-exit-chip')
    await page.waitForSelector('.scene-pill', { state: 'detached', timeout: 10000 }).catch(() => {})
    await waitIdle()
    assert(!(await page.locator('.scene-pill').count()), '退出主题后无主题胶囊')

    assert(pageErrors.length === 0, '无未捕获页面错误' + (pageErrors.length ? `：${JSON.stringify(pageErrors)}` : ''))
    if (failed) {
      console.error(`\n电台回归失败 ${failed} 项`)
    } else {
      console.log('\n电台回归全部通过')
    }
  } catch (err) {
    console.error('ERROR:', err)
    failed++
  } finally {
    await browser.close()
    process.exit(failed ? 1 : 0)
  }
}

void main()
