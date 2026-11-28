import sys, json
from playwright.sync_api import sync_playwright
B='http://localhost:3000'; OUT='/home/claude/shots'; res=[]; errs=[]
def check(name, ok, note=''): res.append((name, ok, note)); print(('PASS ' if ok else 'FAIL ')+name, note)
with sync_playwright() as p:
    br=p.chromium.launch()
    def ctx(): 
        c=br.new_context(viewport={'width':1440,'height':900}, accept_downloads=True); pg=c.new_page()
        pg.on('pageerror', lambda e: errs.append(str(e))); pg.on('console', lambda m: m.type=='error' and errs.append(m.text)); return c,pg
    def login(pg,u):
        pg.goto(B+'/login'); pg.fill('#login',u); pg.fill('#pw','Demo#Pass2026'); pg.click('button:has-text("Sign in")'); pg.wait_for_url(lambda x: '/login' not in x, timeout=15000); pg.wait_for_load_state('networkidle')
    c,pg=ctx()
    pg.goto(B+'/login'); pg.fill('#login','owner'); pg.fill('#pw','wrong-password-1'); pg.click('button:has-text("Sign in")'); pg.wait_for_timeout(1500)
    check('Wrong password rejected', '/login' in pg.url); pg.screenshot(path=f'{OUT}/01-login.png')
    login(pg,'owner')
    for i,(path,name,expect) in enumerate([('/', 'dashboard','Dashboard'),('/employees','employees','SDI-'),('/organisation','organisation','Vikram Mehta'),('/projects','projects','Ayodhya'),('/shifts','shifts','Site 8'),('/rules','rules','Standard'),('/attendance','attendance','Attendance'),('/leave','leave','Leave'),('/payroll','payroll','Payroll'),('/notifications','notifications','Notifications'),('/users','users','Permission matrix'),('/audit','audit','Audit'),('/me','me','Namaste')]):
        n=len(errs); pg.goto(B+path); pg.wait_for_load_state('networkidle'); pg.wait_for_timeout(700)
        body=pg.inner_text('body'); check(f'Page {path} loads', expect in body and len(errs)==n, '' if len(errs)==n else errs[-1][:150])
        pg.screenshot(path=f'{OUT}/{i+2:02d}-{name}.png', full_page=False)
    # leave tabs
    pg.goto(B+'/leave'); pg.wait_for_load_state('networkidle'); pg.click('button:has-text("Emergency")'); pg.wait_for_timeout(800)
    check('Emergency tab lists Rahul', 'Rahul' in pg.inner_text('body')); pg.screenshot(path=f'{OUT}/20-leave-emergency.png')
    pg.click('button:has-text("Calendar")'); pg.wait_for_timeout(900); pg.screenshot(path=f'{OUT}/21-leave-calendar.png')
    pg.click('button:has-text("Approval workflows")'); pg.wait_for_timeout(800); check('Workflows shown', 'Emergency: any one' in pg.inner_text('body')); pg.screenshot(path=f'{OUT}/22-workflows.png')
    # payroll lock + PDF
    pg.goto(B+'/payroll'); pg.wait_for_load_state('networkidle'); pg.wait_for_timeout(800); pg.screenshot(path=f'{OUT}/23-payroll-approved.png')
    pg.click('button:has-text("Lock & publish")'); pg.wait_for_timeout(800)
    if pg.locator('#lr').count(): pg.fill('#lr','Reviewed by owner (demo)'); pg.click('button:has-text("Acknowledge & lock")')
    pg.wait_for_timeout(1500); check('Payroll locked by Super Admin', 'Locked' in pg.inner_text('body') and pg.locator('button:has-text("PDF")').count()>0)
    pg.locator('tr', has_text='Rahul').first.click(); pg.wait_for_timeout(700); pg.screenshot(path=f'{OUT}/24-payroll-breakdown.png'); pg.keyboard.press('Escape')
    pg.goto(B+'/payroll'); pg.wait_for_load_state('networkidle'); pg.wait_for_timeout(800)
    with pg.expect_download() as d: pg.locator('button:has-text("PDF")').first.click()
    f=d.value; f.save_as(f'{OUT}/payslip.pdf'); check('Payslip PDF downloads', open(f'{OUT}/payslip.pdf','rb').read(4)==b'%PDF')
    c.close()
    # HR approves Neha's pending sick leave
    c,pg=ctx(); login(pg,'hr'); pg.goto(B+'/leave'); pg.wait_for_load_state('networkidle'); pg.wait_for_timeout(800)
    pg.screenshot(path=f'{OUT}/25-hr-awaiting.png'); pg.locator('tr', has_text='Neha').first.click(); pg.wait_for_timeout(900); pg.screenshot(path=f'{OUT}/26-request-drawer.png')
    pg.fill('#cmt','Approved – get well soon'); pg.click('button.btn.ok:has-text("Approve")'); pg.wait_for_timeout(1500)
    check('HR approves pending leave', 'Approved' in pg.inner_text('body')); c.close()
    # Employee self-service sees decision; Neha cannot open admin pages
    c,pg=ctx(); login(pg,'neha'); pg.goto(B+'/me'); pg.wait_for_load_state('networkidle'); pg.wait_for_timeout(900)
    b=pg.inner_text('body'); check('Employee sees approved leave with approver', 'Anita Desai' in b); pg.screenshot(path=f'{OUT}/27-employee-self-service.png')
    pg.click('button:has-text("My payslips")'); pg.wait_for_timeout(800); check('Employee sees published payslip', 'Download PDF' in pg.inner_text('body')); pg.screenshot(path=f'{OUT}/28-employee-payslips.png')
    pg.goto(B+'/payroll'); pg.wait_for_load_state('networkidle'); pg.wait_for_timeout(900); check('Employee blocked from payroll data', 'Rajesh' not in pg.inner_text('body'))
    c.close(); br.close()
json.dump({'results':res,'errors':errs}, open(f'{OUT}/results.json','w'), indent=1)
print('errors:', errs[:5])
