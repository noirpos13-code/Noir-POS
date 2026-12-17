// Daftar bank & dompet digital untuk rekening pembayaran developer.
const BANKS = [
  'BCA', 'BRI', 'BNI', 'Mandiri', 'BSI (Bank Syariah Indonesia)', 'CIMB Niaga', 'Permata', 'Danamon', 'BTN', 'OCBC NISP',
  'Maybank', 'Panin', 'Mega', 'Bank Jago', 'SeaBank', 'Jenius (BTPN)', 'blu by BCA Digital', 'Allo Bank', 'Neo Commerce (BNC)',
  'Muamalat', 'BJB', 'Bank DKI', 'Bank Jatim', 'Bank Jateng', 'BPD Bali', 'Bank Aceh Syariah', 'Bank Nagari', 'Bank Sumut', 'Bank Kalbar', 'Bank Papua', 'Bank Mestika',
];
const EWALLETS = ['GoPay', 'OVO', 'DANA', 'ShopeePay', 'LinkAja'];
module.exports = { BANKS, EWALLETS, ALL: [...BANKS, ...EWALLETS] };
