// UI-компоненты: Toast-уведомления, Bottom Sheet со свайпом и интерактивный Donut Chart
(function (global) {
  'use strict';

  const Utils = global.LashUtils;

  /* =========================================================
     Toast-уведомления (CSS transitions, прерываемые)
     ========================================================= */
  function showToast(message, type = 'default') {
    const container = document.getElementById('toast-container');
    if (!container) return;

    const el = document.createElement('div');
    el.className = `toast ${type !== 'default' ? `is-${type}` : ''}`;
    el.textContent = message;
    container.appendChild(el);

    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        el.classList.add('is-visible');
      });
    });

    setTimeout(() => {
      el.classList.remove('is-visible');
      el.addEventListener(
        'transitionend',
        () => {
          if (el.parentNode) el.parentNode.removeChild(el);
        },
        { once: true }
      );
      setTimeout(() => {
        if (el.parentNode) el.parentNode.removeChild(el);
      }, 320);
    }, 2600);
  }

  /* =========================================================
     Bottom Sheet (Выдвижная шторка со свайпом вниз)
     ========================================================= */
  let sheetInitialized = false;
  let isDraggingSheet = false;
  let dragStartY = 0;
  let dragStartTime = 0;
  let currentSwipeY = 0;
  let activePointerId = null;

  function initSheetEvents() {
    if (sheetInitialized) return;
    sheetInitialized = true;

    const backdrop = document.getElementById('sheet-backdrop');
    const sheet = document.getElementById('bottom-sheet');
    const closeBtn = document.getElementById('sheet-close-btn');
    const dragZone = document.getElementById('sheet-drag-zone');

    backdrop.addEventListener('click', closeSheet);
    closeBtn.addEventListener('click', closeSheet);
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !sheet.hidden) {
        closeSheet();
      }
    });

    dragZone.addEventListener('pointerdown', (e) => {
      if (isDraggingSheet) return;
      isDraggingSheet = true;
      activePointerId = e.pointerId;
      dragStartY = e.clientY;
      dragStartTime = Date.now();
      currentSwipeY = 0;
      dragZone.setPointerCapture(e.pointerId);
      sheet.style.transition = 'none';
    });

    dragZone.addEventListener('pointermove', (e) => {
      if (!isDraggingSheet || e.pointerId !== activePointerId) return;
      const delta = e.clientY - dragStartY;
      if (delta < 0) {
        // Лёгкое трение при попытке потянуть вверх
        currentSwipeY = delta * 0.18;
      } else {
        currentSwipeY = delta;
      }
      sheet.style.transform = `translate(-50%, ${currentSwipeY}px)`;
    });

    function endDrag(e) {
      if (!isDraggingSheet || e.pointerId !== activePointerId) return;
      isDraggingSheet = false;
      activePointerId = null;
      sheet.style.transition = '';
      sheet.style.transform = '';

      const elapsed = Math.max(1, Date.now() - dragStartTime);
      const velocity = Math.max(0, currentSwipeY) / elapsed;

      if (currentSwipeY > 90 || velocity > 0.11) {
        closeSheet();
      }
      currentSwipeY = 0;
    }

    dragZone.addEventListener('pointerup', endDrag);
    dragZone.addEventListener('pointercancel', endDrag);
  }

  function openSheet({ title, html, onMount }) {
    initSheetEvents();
    const backdrop = document.getElementById('sheet-backdrop');
    const sheet = document.getElementById('bottom-sheet');
    const titleEl = document.getElementById('sheet-title');
    const bodyEl = document.getElementById('sheet-body');

    titleEl.textContent = title;
    bodyEl.innerHTML = html;
    bodyEl.scrollTop = 0;

    backdrop.hidden = false;
    sheet.hidden = false;
    sheet.classList.remove('is-closing');

    requestAnimationFrame(() => {
      backdrop.classList.add('is-open');
      sheet.classList.add('is-open');
    });

    if (typeof onMount === 'function') {
      onMount(bodyEl);
    }
  }

  function closeSheet() {
    const backdrop = document.getElementById('sheet-backdrop');
    const sheet = document.getElementById('bottom-sheet');
    if (!sheet || sheet.hidden) return;

    backdrop.classList.remove('is-open');
    sheet.classList.remove('is-open');
    sheet.classList.add('is-closing');

    setTimeout(() => {
      backdrop.hidden = true;
      sheet.hidden = true;
      sheet.classList.remove('is-closing');
      document.getElementById('sheet-body').innerHTML = '';
    }, 210);
  }

  /* =========================================================
     Интерактивная кольцевая диаграмма (Donut Chart)
     ========================================================= */
  function renderDonutChart({
    container,
    categoriesData,
    netProfit,
    totalExpenses,
    activeCategory,
    onSelectCategory
  }) {
    if (!container) return;

    const radius = 74;
    const circumference = 2 * Math.PI * radius;
    const hasExpenses = totalExpenses > 0;

    let segmentsSvg = '';
    if (!hasExpenses) {
      segmentsSvg = `
        <circle
          cx="102" cy="102" r="${radius}"
          fill="none"
          stroke="#E8DDD5"
          stroke-width="24"
        />
      `;
    } else {
      let offsetAcc = 0;
      segmentsSvg = categoriesData
        .filter((c) => c.amount > 0)
        .map((c) => {
          const fraction = c.amount / totalExpenses;
          const dash = Math.max(2, fraction * circumference - 2);
          const isSelected = activeCategory === c.name;
          const strokeWidth = isSelected ? 28 : 23;
          const opacity = activeCategory && !isSelected ? 0.45 : 1;
          const seg = `
            <circle
              class="donut-segment"
              data-category="${Utils.escapeHtml(c.name)}"
              cx="102" cy="102" r="${radius}"
              fill="none"
              stroke="${c.color}"
              stroke-width="${strokeWidth}"
              stroke-dasharray="${dash} ${circumference}"
              stroke-dashoffset="${-offsetAcc}"
              stroke-linecap="butt"
              opacity="${opacity}"
            />
          `;
          offsetAcc += fraction * circumference;
          return seg;
        })
        .join('');
    }

    const activeItem = activeCategory
      ? categoriesData.find((c) => c.name === activeCategory)
      : null;

    const centerLabel = activeItem ? activeItem.name : 'Чистая прибыль';
    const centerValue = activeItem
      ? Utils.formatUAH(activeItem.amount)
      : Utils.formatUAH(netProfit);

    const legendHtml = categoriesData
      .map((c) => {
        const pct = totalExpenses > 0 ? Math.round((c.amount / totalExpenses) * 100) : 0;
        const isActive = activeCategory === c.name;
        return `
          <button type="button" class="donut-legend-row ${isActive ? 'is-active' : ''}" data-category="${Utils.escapeHtml(c.name)}">
            <span class="row-gap">
              <span class="cal-dot" style="background:${c.color}"></span>
              <span>${Utils.escapeHtml(c.name)}</span>
            </span>
            <span class="num"><strong>${Utils.formatUAH(c.amount)}</strong> (${pct}%)</span>
          </button>
        `;
      })
      .join('');

    container.innerHTML = `
      <div class="donut-wrap">
        <div class="donut-svg-box">
          <svg class="donut-svg" viewBox="0 0 204 204" role="img" aria-label="Расходы по категориям и чистая прибыль">
            ${segmentsSvg}
          </svg>
          <div class="donut-center">
            <span class="donut-center-label">${Utils.escapeHtml(centerLabel)}</span>
            <span class="donut-center-value num">${Utils.escapeHtml(centerValue)}</span>
          </div>
        </div>
        <div class="donut-legend">
          ${legendHtml}
        </div>
      </div>
    `;

    container.querySelectorAll('[data-category]').forEach((el) => {
      el.addEventListener('click', () => {
        const cat = el.getAttribute('data-category');
        if (typeof onSelectCategory === 'function') {
          onSelectCategory(activeCategory === cat ? null : cat);
        }
      });
    });
  }

  global.LashUI = {
    showToast,
    openSheet,
    closeSheet,
    renderDonutChart
  };
})(window);
