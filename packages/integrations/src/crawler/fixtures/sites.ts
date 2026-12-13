// Fake sites for FixtureSiteFetcher. Hosts are `*.example`; no real businesses.
// host → path → html. A '/robots.txt' entry is honoured like a real robots.txt.
const page = (title: string, body: string, head = '') =>
  `<!doctype html><html><head><title>${title}</title>${head}</head><body>${body}</body></html>`;

export const FIXTURE_SITES: Record<string, Record<string, string>> = {
  // Old WordPress + jQuery 1.x, copyright 2019 (IN)
  'old-wp.example': {
    '/': page(
      'Old WP Dental',
      '<nav><a href="/contact">Contact</a><a href="/about">About</a></nav><footer>&copy; 2019 Old WP Dental</footer>',
      '<meta name="generator" content="WordPress 4.9"><link rel="stylesheet" href="/wp-content/themes/old/style.css"><script src="/wp-includes/js/jquery/jquery-1.12.4.js"></script>',
    ),
    '/contact': page('Contact', '<p>Call +91 98765 00101</p><footer>&copy; 2019</footer>'),
    '/about': page('About', '<p>Serving Ahmedabad since 2005.</p>'),
  },
  // http-only site: use an http:// start URL (US)
  'httponly.example': {
    '/': page('Plain Plumbing', '<a href="/contact">Contact</a><p>Welcome</p>'),
    '/contact': page('Contact', '<p>Call +1 512-555-0101</p>'),
  },
  // Practo booking widget (IN)
  'practo-clinic.example': {
    '/': page(
      'Practo Clinic',
      '<a href="/book">Book</a><iframe src="https://www.practo.com/plugins/book/clinic-1"></iframe>',
    ),
    '/book': page('Book', '<script src="https://www.practo.com/consult/widget.js"></script>'),
  },
  // UPI + Razorpay payment links (IN)
  'upi-shop.example': {
    '/': page(
      'UPI Shop',
      '<a href="/shop">Shop</a><a href="upi://pay?pa=shop@upi&pn=Shop">Pay by UPI</a>',
    ),
    '/shop': page(
      'Shop',
      '<a href="https://rzp.io/l/fake">Pay</a><script src="https://checkout.razorpay.com/v1/checkout.js"></script><a href="https://razorpay.com/payment-button/pbtn_fake">Buy</a>',
    ),
  },
  // Only a PDF form to request service
  'pdf-form.example': {
    '/': page(
      'PDF Form Clinic',
      '<a href="/forms/appointment-request.pdf">Download our appointment form</a>',
    ),
  },
  // US site with Housecall Pro scheduler
  'austin-plumbing.example': {
    '/': page('Austin Plumbing', '<a href="/book">Book online</a><a href="/services">Services</a>'),
    '/book': page(
      'Book',
      '<script src="https://online-booking.housecallpro.com/script.js"></script><a href="https://book.housecallpro.com/book/austin-plumbing/fake">Schedule</a>',
    ),
    '/services': page('Services', '<ul><li>Leak repair</li><li>Water heaters</li></ul>'),
  },
  // robots.txt blocks everything
  'blocked.example': {
    '/robots.txt': 'User-agent: *\nDisallow: /\n',
    '/': page('Blocked', '<p>You should never see this</p>'),
  },
};
