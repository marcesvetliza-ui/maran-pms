import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ThemeProvider, useTheme } from './theme-provider';
const callbacks = new Map<number, FrameRequestCallback>();
let nextId = 0;
function frame() { const work=[...callbacks.values()]; callbacks.clear(); for(const callback of work)callback(0); }
function Picker(){const {theme,setTheme}=useTheme();return <><span data-testid="choice">{theme}</span><button onClick={()=>setTheme('dark')}>Oscuro</button><button onClick={()=>setTheme('light')}>Claro</button></>;}
beforeEach(()=>{
  localStorage.clear();document.documentElement.className='other-class light';callbacks.clear();nextId=0;
  vi.stubGlobal('requestAnimationFrame',(callback:FrameRequestCallback)=>{callbacks.set(++nextId,callback);return nextId;});
  vi.stubGlobal('cancelAnimationFrame',(id:number)=>callbacks.delete(id));
});
afterEach(()=>{cleanup();vi.unstubAllGlobals();document.documentElement.className='';callbacks.clear();});
it('applies and saves the selected theme, temporarily pauses transitions and restores them after paint',()=>{
 render(<ThemeProvider defaultTheme="light"><Picker/><input aria-label="Borrador"/></ThemeProvider>);
 const draft=screen.getByLabelText("Borrador");fireEvent.change(draft,{target:{value:"Reserva en edición"}});
 fireEvent.click(screen.getByText('Oscuro'));
 expect(document.documentElement).toHaveClass('dark','other-class');expect(document.documentElement).not.toHaveClass('light');
 expect(screen.getByLabelText('Borrador')).toBe(draft);expect(draft).toHaveValue('Reserva en edición');
 expect(localStorage.getItem('hotel-ui-theme')).toBe('dark');expect(screen.getByTestId('choice')).toHaveTextContent('dark');
 expect(document.querySelectorAll('style[data-theme-transition-pause]')).toHaveLength(1);
 frame();expect(document.querySelector('style[data-theme-transition-pause]')).not.toBeNull();
 frame();expect(document.querySelector('style[data-theme-transition-pause]')).toBeNull();
});
it('cleans the previous pause on rapid theme changes and leaves only the latest palette',()=>{
 render(<ThemeProvider defaultTheme="light"><Picker/></ThemeProvider>);
 fireEvent.click(screen.getByText('Oscuro'));frame();fireEvent.click(screen.getByText('Claro'));
 expect(document.documentElement).toHaveClass('light');expect(document.documentElement).not.toHaveClass('dark');
 expect(document.querySelectorAll('style[data-theme-transition-pause]')).toHaveLength(1);
 frame();frame();expect(document.querySelector('style[data-theme-transition-pause]')).toBeNull();expect(callbacks.size).toBe(0);
});
it('does not add work when the stored palette is already applied',()=>{
 localStorage.setItem('hotel-ui-theme','light');render(<ThemeProvider><Picker/></ThemeProvider>);
 expect(document.querySelector('style[data-theme-transition-pause]')).toBeNull();expect(callbacks.size).toBe(0);
 fireEvent.click(screen.getByText('Claro'));expect(callbacks.size).toBe(0);
});
it('restores transitions when unmounted before the second frame',()=>{
 const view=render(<ThemeProvider defaultTheme="dark"><Picker/></ThemeProvider>);
 expect(callbacks.size).toBe(1);view.unmount();
 expect(document.querySelector('style[data-theme-transition-pause]')).toBeNull();expect(callbacks.size).toBe(0);
});
it('resolves the initial system preference while retaining the system choice',()=>{
 vi.stubGlobal('matchMedia',()=>({matches:true}));render(<ThemeProvider defaultTheme="system"><Picker/></ThemeProvider>);
 expect(document.documentElement).toHaveClass('dark');expect(screen.getByTestId('choice')).toHaveTextContent('system');frame();frame();
 expect(document.querySelector('style[data-theme-transition-pause]')).toBeNull();
});
