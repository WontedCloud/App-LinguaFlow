/**
 * uiFeedback.js
 * Control de animaciones, estados visuales, banners de resultado y notificaciones seguras contra DOM XSS.
 */
export const UiFeedback = {
  shake(element) {
    if (!element) return;
    element.classList.remove('animate-shake');
    void element.offsetWidth;
    element.classList.add('animate-shake');
    setTimeout(() => element.classList.remove('animate-shake'), 500);
  },

  successPop(element) {
    if (!element) return;
    element.classList.remove('animate-pop');
    void element.offsetWidth;
    element.classList.add('animate-pop');
  },

  /**
   * Establece el estado visual del input de texto
   * @param {HTMLInputElement} inputEl
   * @param {'correct' | 'warning' | 'incorrect' | 'reset'} state
   */
  setInputState(inputEl, state) {
    if (!inputEl) return;
    inputEl.classList.remove('is-correct', 'is-warning', 'is-incorrect');
    if (state === 'correct') {
      inputEl.classList.add('is-correct');
    } else if (state === 'warning') {
      inputEl.classList.add('is-warning');
    } else if (state === 'incorrect') {
      inputEl.classList.add('is-incorrect');
    }
  },

  /**
   * Muestra un toast flotante temporal utilizando nodos de texto seguros (sin innerHTML de usuario)
   */
  toast(message, type = 'info', duration = 3200) {
    const containerId = 'toast-container';
    let container = document.getElementById(containerId);
    if (!container) {
      container = document.createElement('div');
      container.id = containerId;
      container.className = 'fixed lf-toast-host z-50 flex flex-col gap-2 max-w-sm w-[calc(100vw-2rem)] pointer-events-none';
      document.body.appendChild(container);
    }

    const bgColors = {
      success: 'bg-emerald-600 text-white',
      error: 'bg-rose-600 text-white',
      warning: 'bg-amber-600 text-white',
      info: 'bg-slate-800 text-white'
    };

    const toast = document.createElement('div');
    toast.setAttribute('role', 'status');
    toast.setAttribute('aria-live', 'polite');
    toast.className = `p-4 rounded-xl shadow-lg transform transition-all duration-300 translate-y-4 opacity-0 pointer-events-auto flex items-center justify-between text-sm font-medium ${bgColors[type] || bgColors.info}`;

    const textWrap = document.createElement('div');
    textWrap.className = 'flex items-center gap-3';
    const textSpan = document.createElement('span');
    textSpan.textContent = String(message ?? '');
    textWrap.appendChild(textSpan);

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', 'Cerrar notificación');
    closeBtn.className = 'ml-3 text-white/80 hover:text-white font-bold text-lg leading-none';
    closeBtn.textContent = '×';

    toast.appendChild(textWrap);
    toast.appendChild(closeBtn);
    container.appendChild(toast);

    requestAnimationFrame(() => {
      toast.classList.remove('translate-y-4', 'opacity-0');
      toast.classList.add('translate-y-0', 'opacity-100');
    });

    const dismiss = () => {
      toast.classList.add('opacity-0', 'translate-y-2');
      setTimeout(() => toast.remove(), 300);
    };

    closeBtn.addEventListener('click', dismiss);
    setTimeout(dismiss, duration);
  }
};
