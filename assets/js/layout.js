// HeungDev 공통 레이아웃(헤더/푸터/모달) 및 폼 인터랙션 모듈
// assets/partials/header.html, footer.html을 로드하고, file:// 등 오프라인 환경에서도 폴백 지원

const FALLBACK_HEADER = `
<header class="site-header">
  <div class="nav-inner">
    <a class="brand-link" href="{{BASE}}/index.html" aria-label="HeungDev 홈으로 이동">
      <span class="brand-dot" aria-hidden="true"></span>
      <span>HeungDev</span>
      <span class="brand-sub">Android</span>
    </a>
    <button class="nav-toggle" type="button" aria-label="메뉴 열기" aria-expanded="false" data-nav-toggle>☰</button>
    <nav class="nav-links" aria-label="주 메뉴" data-nav-menu>
      <a href="{{BASE}}/index.html" data-nav-id="apps">앱 목록</a>
      <a href="{{BASE}}/privacy.html" data-nav-id="privacy">개인정보처리방침</a>
    </nav>
  </div>
</header>`;

const FALLBACK_FOOTER = `
<footer class="site-footer">
  <div class="footer-inner">
    <div><strong>© 2026 HeungDev</strong> · 온디바이스 중심 Android 개발자</div>
    <div class="footer-links">
      <a href="{{BASE}}/mapory/">맵포리</a>
      <a href="{{BASE}}/metafix/">MetaFix</a>
      <button type="button" data-open-privacy-modal>개인정보처리방침</button>
      <a href="{{BASE}}/privacy.html">심사용 정책 URL</a>
      <a href="mailto:heung.dev@gmail.com">heung.dev@gmail.com</a>
    </div>
  </div>
</footer>
<div class="modal-backdrop" id="privacy-modal" role="dialog" aria-modal="true" aria-labelledby="privacy-modal-title" hidden>
  <div class="modal-panel">
    <div class="modal-head">
      <h2 id="privacy-modal-title">HeungDev 개인정보처리방침 요약</h2>
      <button class="modal-close" type="button" aria-label="닫기" data-close-privacy-modal>✕</button>
    </div>
    <div class="modal-body">
      <div class="callout-box">HeungDev의 Android 앱은 사진·동영상 원본과 GPS 메타데이터를 외부 서버로 전송하지 않으며 100% 온디바이스로 처리합니다.</div>
      <h3>1. 개인정보 수집 및 처리</h3>
      <p>별도 회원 서버를 운영하지 않으며, 모든 데이터는 사용자 기기 내부에만 저장됩니다.</p>
      <h3>2. 문의처</h3>
      <p>이메일: <a href="mailto:heung.dev@gmail.com">heung.dev@gmail.com</a></p>
    </div>
    <div class="modal-foot">
      <a class="btn btn-ghost" href="{{BASE}}/privacy.html">전체 개인정보처리방침 보기 →</a>
      <button class="btn btn-primary" type="button" data-close-privacy-modal>확인</button>
    </div>
  </div>
</div>`;

async function loadPartial(url, fallback, base) {
  let html = fallback;
  try {
    const res = await fetch(url, { cache: 'no-cache' });
    if (res.ok) html = await res.text();
  } catch {
    // file:// 환경 등에서는 내장 폴백 사용
  }
  return html.replaceAll('{{BASE}}', base);
}

function bindNavigation(activeId) {
  const toggle = document.querySelector('[data-nav-toggle]');
  const menu = document.querySelector('[data-nav-menu]');
  if (toggle && menu) {
    toggle.addEventListener('click', () => {
      const open = menu.classList.toggle('is-open');
      toggle.setAttribute('aria-expanded', String(open));
    });
    menu.querySelectorAll('a, button').forEach((el) => {
      el.addEventListener('click', () => {
        menu.classList.remove('is-open');
        toggle.setAttribute('aria-expanded', 'false');
      });
    });
  }
  if (activeId) {
    const active = document.querySelector(`[data-nav-id="${activeId}"]`);
    if (active) active.classList.add('active');
  }
}

function bindPrivacyModal() {
  const modal = document.getElementById('privacy-modal');
  if (!modal) return;

  const openModal = () => {
    modal.hidden = false;
    modal.classList.add('is-open');
    document.body.style.overflow = 'hidden';
  };
  const closeModal = () => {
    modal.classList.remove('is-open');
    modal.hidden = true;
    document.body.style.overflow = '';
  };

  document.querySelectorAll('[data-open-privacy-modal]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      openModal();
    });
  });

  modal.querySelectorAll('[data-close-privacy-modal]').forEach((btn) => {
    btn.addEventListener('click', closeModal);
  });

  modal.addEventListener('click', (e) => {
    if (e.target === modal) closeModal();
  });

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && modal.classList.contains('is-open')) closeModal();
  });
}

function bindTesterForm() {
  const form = document.getElementById('tester-email-form');
  if (!form) return;
  const input = form.querySelector('input[type="email"]');
  const feedback = document.getElementById('tester-form-feedback');

  form.addEventListener('submit', async (e) => {
    const action = (form.getAttribute('action') || '').trim();
    const email = (input?.value || '').trim();

    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      e.preventDefault();
      if (feedback) {
        feedback.textContent = '올바른 Google 계정 이메일 주소를 입력해 주세요.';
        feedback.className = 'form-feedback is-visible form-feedback--err';
      }
      return;
    }

    // action이 비어있거나 예시(#)인 경우 프론트엔드에서 바로 신청 완료 안내 표시
    if (!action || action === '#') {
      e.preventDefault();
      if (feedback) {
        feedback.textContent = `${email} 주소로 비공개 테스트 참여 신청이 접수되었습니다. 승인 후 안내 메일을 보내드리겠습니다.`;
        feedback.className = 'form-feedback is-visible form-feedback--ok';
      }
      form.reset();
    }
  });
}

export async function initLayout() {
  const root = document.body;
  const base = (root.dataset.base || '.').replace(/\/$/, '');
  const activeNav = root.dataset.nav || '';

  const headerMount = document.getElementById('site-header-mount');
  const footerMount = document.getElementById('site-footer-mount');

  const [headerHtml, footerHtml] = await Promise.all([
    headerMount ? loadPartial(`${base}/assets/partials/header.html`, FALLBACK_HEADER, base) : '',
    footerMount ? loadPartial(`${base}/assets/partials/footer.html`, FALLBACK_FOOTER, base) : '',
  ]);

  if (headerMount) headerMount.innerHTML = headerHtml;
  if (footerMount) footerMount.innerHTML = footerHtml;

  bindNavigation(activeNav);
  bindPrivacyModal();
  bindTesterForm();
}

initLayout();
