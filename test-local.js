const fs = require('fs');
const path = require('path');

async function run() {
  const sampleHtml = `<!DOCTYPE html>
<html>
<head>
<style>
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 56px;
    width: 1200px;
    height: 627px;
    overflow: hidden;
    position: relative;
    font-family: 'Segoe UI', Arial, sans-serif;
    background: linear-gradient(135deg, #04383F 0%, #0D6E73 60%, #134E4A 100%);
    color: #FFFFFF;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
  }
  .top-row {
    display: flex;
    justify-content: space-between;
    align-items: center;
  }
  .badge {
    background: rgba(37, 184, 184, 0.2);
    border: 1px solid #25B8B8;
    color: #5EEAD4;
    padding: 10px 20px;
    border-radius: 999px;
    font-size: 18px;
    font-weight: 700;
    letter-spacing: 1.5px;
  }
  .content {
    max-width: 920px;
  }
  h1 {
    font-size: 62px;
    line-height: 1.15;
    margin: 0 0 22px 0;
    font-weight: 800;
  }
  .hl {
    background: #25B8B8;
    color: #FFFFFF;
    padding: 4px 16px;
    border-radius: 10px;
    display: inline-block;
  }
  p {
    font-size: 26px;
    line-height: 1.45;
    margin: 0;
    color: #CBD5E1;
  }
</style>
</head>
<body>
  <div class="top-row">
    <div data-check="logo"><img src="{{DEVSIL_LOGO}}" alt="Devsil" style="height:52px;width:auto;display:block;" /></div>
    <div class="badge" data-check="text">TEAM UPDATE</div>
  </div>
  <div class="content">
    <h1 data-check="text">Planning Our Next <span class="hl">AI Automation</span></h1>
    <p data-check="text">Team aligned on vision, milestones set for rapid development and real-world impact.</p>
  </div>
</body>
</html>`;

  const res = await fetch('http://localhost:3000/render-and-check', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ html: sampleHtml, width: 1200, height: 627 })
  });

  const data = await res.json();
  console.log('Passed:', data.passed);
  console.log('Errors:', data.errors);
  console.log('Checked elements:', data.checked_elements);

  if (data.image_base64) {
    const outPath = path.join(__dirname, 'test-output.png');
    fs.writeFileSync(outPath, Buffer.from(data.image_base64, 'base64'));
    console.log('Saved preview to:', outPath);
  }
}

run().catch(console.error);
