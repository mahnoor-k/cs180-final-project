const progressBar = document.getElementById('progress-bar');
const themeToggle = document.getElementById('theme-toggle');
const themeLabel = document.getElementById('theme-label');
const allJumpLinks = Array.from(document.querySelectorAll('.toc-list a[data-section]'));
const topLinks = Array.from(document.querySelectorAll('.toc-list > li > a[data-section]'));
const subLinks = Array.from(document.querySelectorAll('.toc-sub a[data-section]'));

function setTheme(theme) {
  const isLight = theme === 'light';
  document.documentElement.dataset.theme = isLight ? 'light' : 'dark';
  if (themeLabel) {
    themeLabel.textContent = isLight ? 'Night mode' : 'Light mode';
  }
}

if (themeToggle) {
  setTheme(localStorage.getItem('site-theme') || 'dark');
  themeToggle.addEventListener('click', () => {
    const theme = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
    setTheme(theme);
    localStorage.setItem('site-theme', theme);
  });
}

const trackedElements = allJumpLinks
  .map((link) => document.getElementById(link.dataset.section))
  .filter(Boolean);

function updateProgress() {
  if (!progressBar) return;
  const maxScroll = document.documentElement.scrollHeight - window.innerHeight;
  const pct = maxScroll > 0 ? Math.min(100, Math.max(0, (window.scrollY / maxScroll) * 100)) : 0;
  progressBar.style.width = `${pct.toFixed(1)}%`;
}

function setActiveTarget(id) {
  const activeEl = document.getElementById(id);
  const parentSection = activeEl ? activeEl.closest('.blog-section') : null;
  const parentId = parentSection ? parentSection.id : id;

  for (const link of topLinks) {
    link.classList.toggle('active', link.dataset.section === parentId);
  }
  for (const link of subLinks) {
    link.classList.toggle('active', link.dataset.section === id);
  }
}

if (trackedElements.length > 0 && 'IntersectionObserver' in window) {
  const observer = new IntersectionObserver(
    (entries) => {
      const visible = entries
        .filter((entry) => entry.isIntersecting)
        .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
      if (visible.length > 0) {
        setActiveTarget(visible[0].target.id);
      }
    },
    {
      rootMargin: '-18% 0px -65% 0px',
      threshold: 0,
    },
  );

  for (const el of trackedElements) {
    observer.observe(el);
  }
  setActiveTarget(trackedElements[0].id);
}

window.addEventListener('scroll', updateProgress, { passive: true });
window.addEventListener('resize', updateProgress, { passive: true });
updateProgress();
