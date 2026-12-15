const progressBar = document.getElementById('progress-bar');
const tocLinks = Array.from(document.querySelectorAll('.toc-list a[data-section]'));
const sections = tocLinks
  .map((link) => document.getElementById(link.dataset.section))
  .filter(Boolean);

function updateProgress() {
  if (!progressBar) return;
  const maxScroll = document.documentElement.scrollHeight - window.innerHeight;
  const pct = maxScroll > 0 ? Math.min(100, Math.max(0, (window.scrollY / maxScroll) * 100)) : 0;
  progressBar.style.width = `${pct.toFixed(1)}%`;
}

function setActiveLink(id) {
  for (const link of tocLinks) {
    link.classList.toggle('active', link.dataset.section === id);
  }
}

if (sections.length > 0 && 'IntersectionObserver' in window) {
  const observer = new IntersectionObserver(
    (entries) => {
      const visible = entries
        .filter((entry) => entry.isIntersecting)
        .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
      if (visible.length > 0) {
        setActiveLink(visible[0].target.id);
      }
    },
    {
      rootMargin: '-18% 0px -65% 0px',
      threshold: 0,
    },
  );

  for (const section of sections) {
    observer.observe(section);
  }
  setActiveLink(sections[0].id);
}

window.addEventListener('scroll', updateProgress, { passive: true });
window.addEventListener('resize', updateProgress, { passive: true });
updateProgress();
