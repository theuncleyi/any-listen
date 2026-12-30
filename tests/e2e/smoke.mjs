#!/usr/bin/env node
// 部署后冒烟测试（只做可逆的 UI 检查，不改动用户数据）：
//   ANYLISTEN_PASSWORD=xxx node tests/e2e/smoke.mjs
// 密码也支持放在 ~/.anylisten-e2e-password；站点默认 https://music.theuncleyi.com，
// 可用 ANYLISTEN_URL 覆盖；通过本机 Chrome（channel=chrome）以 iPhone 尺寸运行。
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
const test = async (name, fn) => {
  try {
    await fn()
    console.log(`  ✓ ${name}`)
  } catch (err) {
    failed++
    console.log(`  ✗ ${name}`)
    console.log(`    ${(err && err.message) || err}`)
  }
}
const assert = (cond, msg) => {
  if (!cond) throw new Error(msg)
}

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
  page.on('pageerror', (err) => pageErrors.push(err.message))

  try {
    console.log(`\nSmoke against ${BASE_URL}`)

    await test('登录成功并进入主界面', async () => {
      await page.goto(BASE_URL, { waitUntil: 'domcontentloaded', timeout: 45000 })
      await page.waitForSelector('input[type="password"]', { timeout: 30000 })
      await page.fill('input[type="password"]', PASSWORD)
      await page.keyboard.press('Enter')
      await page.waitForSelector('.radio-fab', { timeout: 30000 })
      await page.waitForTimeout(800)
      // 下载任务提示浮层可能挡住点击，测试期间隐藏
      await page.addStyleTag({ content: '.download-toasts{display:none !important}' })
      // 手机端登录后会自动进入电台：等它出现并退出（最多等 40 秒，未出现则继续），冒烟按原流程进行
      const deadline = Date.now() + 40000
      while (Date.now() < deadline) {
        if (await page.locator('.radio-page').count()) {
          await page.click('.radio-page .exit-btn')
          await page.waitForFunction(() => !document.querySelector('.radio-page'), undefined, { timeout: 10000 })
          await page.waitForTimeout(400)
          break
        }
        await new Promise((resolve) => setTimeout(resolve, 300))
      }
    })

    await test('侧边栏：手机收藏无数字徽标，分类/列表分组正确', async () => {
      await page.click('.aside-toggle')
      await page.waitForSelector('.my-list-container .user-list-item')
      await page.waitForTimeout(300)
      const info = await page.evaluate(() => ({
        loveBadge: !!document.querySelector('.aside-nav a[href*="id=love"] .badge'),
        titles: [...document.querySelectorAll('.my-list-container .section-title')].map((el) => el.textContent.trim()),
        groupCounts: [...document.querySelectorAll('.my-list-container .list-group')].map((ul) => ul.children.length),
        moreBtns: document.querySelectorAll('.my-list-container .user-list-item .item-more').length,
        navTexts: [...document.querySelectorAll('.aside-nav .nav-item')].map((li) => li.textContent.trim()),
      }))
      assert(!info.loveBadge, '手机收藏仍显示数字徽标')
      assert(info.titles.includes('我的分类') && info.titles.includes('我的列表'), `分组标题不符：${JSON.stringify(info.titles)}`)
      assert(info.groupCounts[0] === 2, `我的分类应有 2 项（按歌手/按评分），实际 ${info.groupCounts[0]}`)
      assert(info.moreBtns > 0, '我的列表缺少更多操作按钮')
      assert(info.navTexts.some((t) => t.includes('手机收藏')), '侧边栏缺少手机收藏入口')
    })

    await test('我的列表「…」菜单可打开（包含编辑列表）', async () => {
      await page.locator('.my-list-container .user-list-item .item-more').first().click()
      await page.waitForSelector('.menu .menu-item', { state: 'visible', timeout: 5000 })
      await page.waitForTimeout(200)
      const items = await page.evaluate(() => [...document.querySelectorAll('.menu .menu-item')].map((el) => el.textContent.trim()))
      assert(items.some((t) => t.includes('编辑列表')), `菜单项异常：${JSON.stringify(items)}`)
      // 关闭菜单但不要关掉侧边抽屉
      await page.keyboard.press('Escape')
      await page.waitForTimeout(300)
      const menuStillOpen = await page.evaluate(() => {
        const el = document.querySelector('.menu')
        if (!el) return false
        const style = getComputedStyle(el)
        return style.pointerEvents !== 'none' && style.opacity !== '0'
      })
      if (menuStillOpen) {
        await page.locator('.aside-logo').click({ force: true })
        await page.waitForTimeout(300)
      }
    })

    await test('手机收藏页：四个按钮同一行且批量下载有独立图标', async () => {
      await page.click('.aside-nav a[href*="id=love"]')
      await page.waitForSelector('.header .btns .btn', { timeout: 15000 })
      await page.waitForTimeout(600)
      const btns = await page.evaluate(() => {
        const viewport = document.documentElement.clientWidth
        return {
          viewport,
          btns: [...document.querySelectorAll('.header .btns .btn')].map((b) => {
            const r = b.getBoundingClientRect()
            const use = b.querySelector('svg use')
            return {
              text: b.textContent.trim(),
              top: Math.round(r.top),
              right: Math.round(r.right),
              icon: use?.getAttribute('xlink:href') ?? use?.getAttribute('href') ?? null,
            }
          }),
        }
      })
      for (const label of ['播放全部', '随机播放', '批量打分', '批量下载']) {
        assert(btns.btns.some((b) => b.text === label), `缺少按钮：${label}`)
      }
      const tops = new Set(btns.btns.map((b) => b.top))
      assert(tops.size === 1, `按钮不在同一行：${JSON.stringify(btns.btns.map((b) => [b.text, b.top]))}`)
      assert(Math.max(...btns.btns.map((b) => b.right)) <= btns.viewport, '按钮超出屏幕宽度')
      const dl = btns.btns.find((b) => b.text === '批量下载')
      assert(dl && dl.icon === '#icon-download-tray', `批量下载图标异常：${dl?.icon}`)
      for (const b of btns.btns) assert(!!b.icon, `${b.text} 缺少图标`)
    })

    await test('批量下载选歌弹窗默认全不选，全选/全不选与取消可用', async () => {
      await page.locator('.header .btns .btn', { hasText: '批量下载' }).click()
      await page.waitForSelector('.modal .song-row', { timeout: 10000 })
      await page.waitForTimeout(300)
      const initial = await page.evaluate(() => {
        const inputs = [...document.querySelectorAll('.modal .song-row input[type=checkbox]')]
        const nextBtn = [...document.querySelectorAll('.modal .footer .btn')].find((b) => b.textContent.includes('下一步'))
        return {
          total: inputs.length,
          checked: inputs.filter((i) => i.checked).length,
          nextDisabled: nextBtn ? nextBtn.disabled : null,
        }
      })
      assert(initial.total > 0, '选歌弹窗没有歌曲行')
      assert(initial.checked === 0, `默认应全不选，实际选中 ${initial.checked}/${initial.total}`)
      assert(initial.nextDisabled === true, '未选歌时「下一步」应禁用')

      const allBtn = page.locator('.modal .pick-row .link-btn')
      await allBtn.click()
      await page.waitForTimeout(150)
      const allChecked = await page.evaluate(() => [...document.querySelectorAll('.modal .song-row input[type=checkbox]')].filter((i) => i.checked).length)
      assert(allChecked === initial.total, `全选失败：${allChecked}/${initial.total}`)
      await allBtn.click()
      await page.waitForTimeout(150)
      const noneChecked = await page.evaluate(() => [...document.querySelectorAll('.modal .song-row input[type=checkbox]')].filter((i) => i.checked).length)
      assert(noneChecked === 0, `全不选失败：${noneChecked}`)

      await page.locator('.modal .footer .btn', { hasText: '取消' }).click()
      await page.waitForTimeout(500)
      const modalCount = await page.evaluate(() => document.querySelectorAll('.modal').length)
      assert(modalCount === 0, `取消后弹窗未关闭（${modalCount}）`)
    })

    await test('播放详情：无纯享歌词胶囊，LRC 按钮可进入/退出纯享歌词', async () => {
      const pic = page.locator('.player-inner img').first()
      if (!(await pic.count())) {
        console.log('    （播放条无当前歌曲，跳过播放详情检查）')
        return
      }
      await pic.click({ force: true })
      await page.waitForSelector('.play-detail', { timeout: 15000 })
      await page.waitForTimeout(800)
      const zenEntry = await page.locator('.zen-entry').count()
      assert(zenEntry === 0, '播放详情仍存在纯享歌词胶囊入口')
      const zenBtn = page.locator('.lyric-zen-btn')
      assert((await zenBtn.count()) > 0, '缺少纯享歌词按钮')
      await zenBtn.click()
      await page.waitForSelector('.lyric-zen', { timeout: 5000 })
      await page.waitForTimeout(300)
      await page.click('.lyric-zen .zen-back')
      await page.waitForTimeout(400)
      assert((await page.locator('.lyric-zen').count()) === 0, '纯享歌词未关闭')
    })

    await test('运行期间无未捕获页面错误', async () => {
      assert(pageErrors.length === 0, `pageerror: ${pageErrors.slice(0, 3).join(' | ')}`)
    })
  } finally {
    await browser.close()
  }

  console.log(failed ? `\n${failed} 项失败\n` : '\n全部通过\n')
  process.exit(failed ? 1 : 0)
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
