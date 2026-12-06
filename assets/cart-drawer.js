class CartDrawer extends HTMLElement {
  constructor() {
    super();

    this.addEventListener('keyup', (evt) => evt.code === 'Escape' && this.close());
    this.addEventListener('click', (event) => {
      if (event.target.id === 'CartDrawer-Overlay') this.close();
    });
    this.addEventListener('submit', (event) => {
      if (event.target.matches('[data-cart-coupon]')) this.applyCoupon(event);
      if (event.submitter?.id === 'CartDrawer-Checkout') {
        if (this.checkoutPending || this.couponPending || this.querySelector('[data-lytony-offer] [aria-disabled="true"]')) {
          event.preventDefault();
          return;
        }
        this.checkoutPending = true;
        event.submitter.setAttribute('aria-busy', 'true');
        event.submitter.setAttribute('aria-disabled', 'true');
      }
    });
    this.addEventListener('change', (event) => {
      if (!event.target.matches('#LytonyCartVariant')) return;
      const form = event.target.form;
      const option = event.target.selectedOptions[0];
      form.elements.quantity.value = option.dataset.quantity;
      form.querySelector('[data-offer-price]').textContent = option.dataset.price;
      const compare = form.querySelector('[data-offer-compare]');
      compare.textContent = option.dataset.compare || '';
      compare.hidden = !option.dataset.compare;
    });
    window.addEventListener('pageshow', () => {
      this.checkoutPending = false;
      const checkout = this.querySelector('#CartDrawer-Checkout');
      checkout?.removeAttribute('aria-busy');
      checkout?.removeAttribute('aria-disabled');
    });
    this.setHeaderCartIconAccessibility();
  }

  setHeaderCartIconAccessibility() {
    const cartLink = document.querySelector('#cart-icon-bubble');
    if (!cartLink) return;

    cartLink.setAttribute('role', 'button');
    cartLink.setAttribute('aria-haspopup', 'dialog');
    cartLink.addEventListener('click', (event) => {
      event.preventDefault();
      this.open(cartLink);
    });
    cartLink.addEventListener('keydown', (event) => {
      if (event.code.toUpperCase() === 'SPACE') {
        event.preventDefault();
        this.open(cartLink);
      }
    });
  }

  open(triggeredBy) {
    if (this.opening || this.classList.contains('active')) return;
    if (triggeredBy) this.setActiveElement(triggeredBy);
    const cartDrawerNote = this.querySelector('[id^="Details-"] summary');
    if (cartDrawerNote && !cartDrawerNote.hasAttribute('role')) this.setSummaryAccessibility(cartDrawerNote);
    requestAnimationFrame(() => {
      if (!this.opening) return;
      this.opening = false;
      this.classList.add('animate', 'active');
      this.focusDialog();
    });
    this.opening = true;

    document.body.classList.add('overflow-hidden');

    // cart-drawer-items is a CartItems subclass that extends createViewEventElement.
    // Its `view-event-trigger="manual"` skips auto-dispatch on connect; we fire
    // it here when the drawer opens, with `context: 'dialog'` from the payload attribute.
    this.querySelector('cart-drawer-items')?.dispatchViewEvent();
  }

  close() {
    this.opening = false;
    this.classList.remove('active');
    removeTrapFocus(this.activeElement?.isConnected ? this.activeElement : document.querySelector('#cart-icon-bubble'));
    document.body.classList.remove('overflow-hidden');
  }

  setSummaryAccessibility(cartDrawerNote) {
    cartDrawerNote.setAttribute('role', 'button');
    cartDrawerNote.setAttribute('aria-expanded', 'false');

    if (cartDrawerNote.nextElementSibling.getAttribute('id')) {
      cartDrawerNote.setAttribute('aria-controls', cartDrawerNote.nextElementSibling.id);
    }

    cartDrawerNote.addEventListener('click', (event) => {
      event.currentTarget.setAttribute('aria-expanded', !event.currentTarget.closest('details').hasAttribute('open'));
    });

    cartDrawerNote.parentElement.addEventListener('keyup', onKeyUpEscape);
  }

  focusDialog(selector = '.drawer__close') {
    const dialog = this.querySelector('.drawer__inner');
    const focus = [...dialog.querySelectorAll(selector)].find((element) => element.getClientRects().length);
    trapFocus(dialog, focus || dialog);
  }

  renderContents(parsedState, { open = true, focusSelector } = {}) {
    const active = this.classList.contains('active');
    const scroll = this.querySelector('.lytony-cart__scroll')?.scrollTop;
    const progress = this.shippingProgress();
    this.productId = parsedState.id;
    for (const section of this.getSectionsToRender()) {
      const target = section.selector ? document.querySelector(section.selector) : document.getElementById(section.id);
      const html = parsedState.sections?.[section.id];
      const source = html && this.getSectionDOM(html, section.selector);
      if (target && source) target.replaceChildren(...source.childNodes);
    }
    this.classList.toggle('is-empty', Boolean(this.querySelector('cart-drawer-items.is-empty')));
    if (active) {
      this.animateShippingProgress(progress);
      const scroller = this.querySelector('.lytony-cart__scroll');
      if (scroller && scroll) scroller.scrollTop = scroll;
      this.focusDialog(focusSelector);
    } else if (open) {
      this.open();
    }
  }

  shippingProgress() {
    return this.querySelector('.lytony-cart__progress span')?.style.inlineSize;
  }

  animateShippingProgress(previous) {
    const fill = this.querySelector('.lytony-cart__progress span');
    if (!fill || !previous || previous === fill.style.inlineSize ||
        window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    fill.animate([{ inlineSize: previous }, { inlineSize: fill.style.inlineSize }], {
      duration: 250,
      easing: 'ease-out',
    });
  }

  async applyCoupon(event) {
    event.preventDefault();
    const form = event.target;
    const code = form.elements.discount.value.trim();
    const status = form.querySelector('[data-coupon-status]');
    if (this.couponPending || this.querySelector('[data-lytony-offer] [aria-disabled="true"]')) return;
    if (!code || code.includes(',')) {
      status.textContent = 'הזינו קוד קופון אחד.';
      return;
    }

    const existing = [...form.querySelectorAll('[data-applied-code]')].map((node) => node.dataset.appliedCode);
    const codes = existing.filter((value) => value.toLowerCase() !== code.toLowerCase());
    codes.push(code);
    this.couponPending = true;
    const button = form.querySelector('button');
    button.disabled = true;
    status.textContent = 'בודקים את הקופון…';
    try {
      const config = fetchConfig();
      config.body = JSON.stringify({
        discount: codes.join(','),
        sections: this.getSectionsToRender().map(({ id }) => id),
        sections_url: window.location.pathname,
      });
      const response = await fetch(`${routes.cart_update_url}.js`, config);
      const cart = await response.json();
      if (!response.ok || cart.errors || cart.status) throw new Error('Coupon update failed');

      if (!cart.sections?.['cart-drawer']) {
        const sections = await fetch(`${routes.cart_url}?sections=cart-drawer,cart-icon-bubble`);
        if (!sections.ok) throw new Error('Cart sections unavailable');
        cart.sections = await sections.json();
        if (!cart.sections?.['cart-drawer']) throw new Error('Cart drawer unavailable');
      }
      this.renderContents(cart, { open: false, focusSelector: '#LytonyCartCoupon' });
      publish(PUB_SUB_EVENTS.cartUpdate, { source: 'lytony-coupon', cartData: cart });
      const updatedForm = this.querySelector('[data-cart-coupon]');
      if (!updatedForm) return;
      const applied = Array.isArray(cart.discount_codes)
        ? cart.discount_codes.some((entry) => entry.applicable && entry.code.toLowerCase() === code.toLowerCase())
        : [...updatedForm.querySelectorAll('[data-applied-code]')].some(
            (entry) => entry.dataset.appliedCode.toLowerCase() === code.toLowerCase()
          );
      updatedForm.querySelector('[data-coupon-status]').textContent = applied
        ? 'הקופון הוחל.'
        : 'הקופון לא חל על ההזמנה הנוכחית.';
      if (!applied) updatedForm.elements.discount.value = code;
    } catch {
      status.textContent = 'לא הצלחנו לעדכן את הקופון. נסו שוב.';
    } finally {
      button.disabled = false;
      this.couponPending = false;
    }
  }

  getSectionInnerHTML(html, selector = '.shopify-section') {
    return new DOMParser().parseFromString(html, 'text/html').querySelector(selector).innerHTML;
  }

  getSectionsToRender() {
    return [
      {
        id: 'cart-drawer',
        selector: '#CartDrawer',
      },
      {
        id: 'cart-icon-bubble',
      },
    ];
  }

  getSectionDOM(html, selector = '.shopify-section') {
    return new DOMParser().parseFromString(html, 'text/html').querySelector(selector);
  }

  setActiveElement(element) {
    this.activeElement = element;
  }
}

customElements.define('cart-drawer', CartDrawer);

class CartDrawerItems extends CartItems {
  getSectionsToRender() {
    return [
      {
        id: 'CartDrawer',
        section: 'cart-drawer',
        selector: '.drawer__inner',
      },
      {
        id: 'cart-icon-bubble',
        section: 'cart-icon-bubble',
        selector: '.shopify-section',
      },
    ];
  }
}

customElements.define('cart-drawer-items', CartDrawerItems);
