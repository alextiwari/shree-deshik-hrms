import json
from playwright.sync_api import sync_playwright
B='http://localhost:3000'; OUT='/home/claude/shots3'; res=[]; errs=[]
def check(name, ok, note=''): res.append((name, bool(ok), note)); print(('PASS ' if ok else 'FAIL ')+name, note)
with sync_playwright() as p:
    br=p.chromium.launch()
    def ctx(u):
        c=br.new_context(viewport={'width':1440,'height':900}, accept_downloads=True); pg=c.new_page()
        pg.on('pageerror', lambda e: errs.append(f'{u}: {e}'))
        pg.goto(B+'/login'); pg.fill('#login',u); pg.fill('#pw','Demo#Pass2026'); pg.click('button:has-text("Sign in")'); pg.wait_for_url(lambda x: '/login' not in x, timeout=15000); pg.wait_for_load_state('networkidle'); return c,pg
    def go(pg, path): pg.goto(B+path); pg.wait_for_load_state('networkidle'); pg.wait_for_timeout(600)
    def shot(pg, n): pg.screenshot(path=f'{OUT}/{n}.png')
    def toast_has(pg, t): pg.wait_for_timeout(900); return t in pg.inner_text('body')
    # ---- Owner: assets + recovery decision
    c,pg=ctx('owner'); go(pg,'/assets'); b=pg.inner_text('body')
    check('Assets inventory loads', 'AST-0001' in b and 'Redmi Note 13' in b); shot(pg,'01-assets')
    pg.locator('tr', has_text='Redmi Note 13').first.click(); pg.wait_for_timeout(800); check('Asset drawer shows custody & events', 'Custody history' in pg.inner_text('.drawer') and 'acknowledged' in pg.inner_text('.drawer')); shot(pg,'02-asset-drawer')
    pg.keyboard.press('Escape'); go(pg,'/assets'); pg.click('button.tab:has-text("Damage")') if pg.locator('button.tab:has-text("Damage")').count() else pg.click('text=Damage & loss recovery'); pg.wait_for_timeout(700)
    check('Recovery proposal listed', 'Screen cracked' in pg.inner_text('body')); pg.click('button:has-text("Decide")'); pg.wait_for_timeout(400)
    pg.fill('.modal textarea', 'Employee heard on phone; 50% of repair cost agreed (DEMO)'); pg.fill('.modal input[type=number]', '1250'); shot(pg,'03-recovery-decision')
    pg.click('.modal button:has-text("Save decision")'); check('Owner approves recovery', toast_has(pg,'Decision recorded'))
    pg.click('text=Unreturned / exit'); pg.wait_for_timeout(700); check('Overdue tool listed in unreturned report', 'Leica level machine' in pg.inner_text('body')); shot(pg,'04-unreturned')
    c.close()
    # ---- HR: approve allowance created by Accounts
    c,pg=ctx('hr'); go(pg,'/allowances'); check('Allowances page shows pending approval', 'to approve' in pg.inner_text('body')); shot(pg,'05-allowances')
    pg.locator('tr', has_text='Neha').locator('button:has-text("Approve")').click(); check('HR approves allowance made by Accounts', toast_has(pg,'Approved'))
    pg.click('text=Advances & loans'); pg.wait_for_timeout(700); check('Advance shows recovery plan', 'Suresh' in pg.inner_text('body')); shot(pg,'06-advances')
    go(pg,'/hr'); check('Exits list shows Neha resignation', 'Neha Solanki' in pg.inner_text('body'))
    pg.locator('tr', has_text='Neha').first.click(); pg.wait_for_timeout(700); pg.click('.drawer button:has-text("Accept")'); pg.wait_for_timeout(300); pg.click('.modal button:has-text("Save")'); pg.wait_for_timeout(1200)
    check('HR accepts resignation → clearance checklist', 'Clearance' in pg.inner_text('.drawer') and 'Work & document handover' in pg.inner_text('.drawer')); shot(pg,'07-exit-clearance')
    pg.keyboard.press('Escape'); go(pg,'/hr'); pg.get_by_role('tab', name='Recruitment').click(); pg.wait_for_timeout(900); check('Recruitment pipeline', 'Jignesh Vasava' in pg.inner_text('body')); shot(pg,'08-recruitment')
    pg.click('text=Announcements'); pg.wait_for_timeout(600); shot(pg,'09-announcements')
    c.close()
    # ---- Accounts: review + pay a claim
    c,pg=ctx('accounts'); go(pg,'/expenses'); check('Review queue lists Rahul claim', 'Kim cement depot visit' in pg.inner_text('body')); shot(pg,'10-expenses-queue')
    pg.locator('tr', has_text='Kim cement').first.click(); pg.wait_for_timeout(900); d=pg.inner_text('.drawer')
    check('Claim drawer: items, receipt, km rate', 'binding-wire-bill.pdf' in d and '42 km' in d); shot(pg,'11-claim-drawer')
    pg.click('.drawer button:has-text("Approve…")'); pg.wait_for_timeout(400); shot(pg,'12-approve-amounts'); pg.click('.modal button.btn.ok'); check('Accounts approves claim', toast_has(pg,'Approved'))
    pg.wait_for_timeout(600); pg.click('.drawer button:has-text("Record payment")'); pg.wait_for_timeout(300); pg.fill('#pr','DEMO-UTR-7788'); pg.click('.modal button:has-text("Save payment")')
    check('Payment recorded → Paid', toast_has(pg,'Payment recorded') and 'PAY-' in pg.inner_text('.drawer')); shot(pg,'13-claim-paid')
    pg.keyboard.press('Escape'); go(pg,'/expenses'); pg.click('text=Employee ledger'); pg.wait_for_timeout(900); check('Employee ledger', 'Rahul Patel' in pg.inner_text('body')); shot(pg,'14-ledger')
    pg.click('text=Project ledger'); pg.wait_for_timeout(800); shot(pg,'15-project-ledger')
    with pg.expect_download() as dl: pg.click('button:has-text("Export CSV")')
    f=dl.value; f.save_as(f'{OUT}/ledger.csv'); check('Ledger CSV export', open(f'{OUT}/ledger.csv').read().startswith('code,'))
    c.close()
    # ---- Site manager: approve task
    c,pg=ctx('vikram'); go(pg,'/tasks'); check('Task review queue', 'plinth beam' in pg.inner_text('body')); shot(pg,'16-tasks')
    pg.locator('tr', has_text='Rahul').first.click(); pg.wait_for_timeout(800); shot(pg,'17-task-drawer'); pg.click('.drawer button:has-text("Approve completion")'); check('Manager approves task completion', toast_has(pg,'Marked completed'))
    pg.keyboard.press('Escape'); go(pg,'/tasks'); pg.click('text=Team performance'); pg.wait_for_timeout(800); shot(pg,'18-team-performance')
    c.close()
    # ---- Employee self-service
    c,pg=ctx('rahul')
    for t,n,txt in [('assets','19-me-assets','Redmi Note 13'),('expenses','20-me-expenses','Kim cement depot'),('tasks','21-me-tasks','TSK-'),('records','22-me-records','ID proof'),('news','23-me-news','Slab casting')]:
        go(pg,f'/me?tab={t}'); check(f'Self-service tab {t}', txt in pg.inner_text('body')); shot(pg,n)
    go(pg,'/me?tab=expenses'); pg.click('button:has-text("New claim")'); pg.wait_for_timeout(400); shot(pg,'24-me-new-claim'); pg.keyboard.press('Escape')
    go(pg,'/expenses'); pg.wait_for_timeout(500); check('Employee sees no other people’s claims', 'Priya' not in pg.inner_text('body'))
    nav=pg.inner_text('nav'); check('Employee menu hides admin modules', 'Assets & Inventory' not in nav and 'HR Lifecycle' not in nav)
    c.close(); br.close()
json.dump({'results':res,'errors':errs}, open(f'{OUT}/results.json','w'), indent=1)
print('passed', sum(1 for r in res if r[1]), '/', len(res)); print('page errors:', errs[:5])
