from pathlib import Path
root = Path(__file__).resolve().parent
css = (root / 'prototype.css').read_text()
js = (root / 'prototype.js').read_text()
assert '</script' not in js.lower()
html = '''<!doctype html>
<html lang="en" data-theme="light">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="description" content="Permahub UI/UX design prototype v2. All data and outcomes are illustrative. No live API or provider operations.">
<title>Permahub · Design v2</title>
<style>''' + css + '''</style>
</head>
<body>
<a class="skip" href="#main">Skip to content</a>
<div id="root"></div>
<button class="review-launcher" data-action="review" aria-haspopup="dialog"><strong>V2</strong><span>Design preview</span><span class="extra">· Sample data</span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 10l5 5 5-5"/></svg></button>
<dialog id="dialog" aria-label="Design dialog"><div id="dialog-content"></div></dialog>
<div id="toast" class="toast" role="status" aria-live="polite"></div>
<script>''' + js + '''</script>
</body>
</html>
'''
(root / 'permahub-v2.html').write_text(html)
print(f'Built standalone prototype: {len(html.encode()):,} bytes')
