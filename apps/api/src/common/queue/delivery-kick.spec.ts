import { requestDelivery, takeDeliveryRequest } from './delivery-kick';
import { formatBytes } from '../../modules/health/health.controller';

describe('delivery kick', () => {
  it('is taken once after notifications are queued', () => {
    takeDeliveryRequest();
    expect(takeDeliveryRequest()).toBe(false);
    requestDelivery();
    requestDelivery();
    expect(takeDeliveryRequest()).toBe(true);
    expect(takeDeliveryRequest()).toBe(false);
  });
});

describe('formatBytes', () => {
  it('formats Redis memory readably', () => {
    expect(formatBytes(783)).toBe('783 B');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(1_572_864)).toBe('1.5 MB');
  });
});
