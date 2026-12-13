import { describe, expect, it } from 'vitest';
import { chooseStartCamera, looksBuiltIn, looksLikePhone } from '../src/input/cameraChoice';

const mac = { deviceId: 'mac', label: 'FaceTime HD Camera (Built-in)' };
const iphone = { deviceId: 'phone', label: "iPhone Camera" };
const desk = { deviceId: 'desk', label: 'iPhone Desk View Camera' };
const usb = { deviceId: 'usb', label: 'Logitech BRIO (046d:085e)' };

describe('start camera', () => {
  it('tells phones from laptop cameras', () => {
    expect(looksLikePhone(iphone.label)).toBe(true);
    expect(looksLikePhone(desk.label)).toBe(true);
    expect(looksLikePhone('Continuity Camera')).toBe(true);
    expect(looksBuiltIn(mac.label)).toBe(true);
    expect(looksBuiltIn('MacBook Pro Camera')).toBe(true);
    expect(looksBuiltIn(usb.label)).toBe(false);
  });

  it('starts on the laptop camera even when the phone is listed first', () => {
    expect(chooseStartCamera([iphone, desk, mac])?.deviceId).toBe('mac');
  });

  it('the laptop camera wins over any saved camera; a saved camera is kept when there is no laptop camera', () => {
    expect(chooseStartCamera([iphone, mac], 'phone')?.deviceId).toBe('mac');
    expect(chooseStartCamera([iphone, mac, usb], 'usb')?.deviceId).toBe('mac');
    expect(chooseStartCamera([iphone, usb], 'usb')?.deviceId).toBe('usb');
    expect(chooseStartCamera([iphone, usb], 'phone')?.deviceId).toBe('usb');
  });

  it('finds the laptop camera even when the phone is not named "iPhone"', () => {
    const odd = { deviceId: 'phone', label: '15 Pro Camera' };
    expect(chooseStartCamera([odd, { deviceId: 'mac', label: 'MacBook Pro Camera' }])?.deviceId).toBe('mac');
  });

  it('with no laptop camera, takes any camera that is not a phone', () => {
    expect(chooseStartCamera([iphone, usb])?.deviceId).toBe('usb');
  });

  it('gives no answer when names are hidden or there is only a phone', () => {
    expect(chooseStartCamera([{ deviceId: 'a', label: '' }])).toBeNull();
    expect(chooseStartCamera([iphone])).toBeNull();
    expect(chooseStartCamera([])).toBeNull();
  });
});
