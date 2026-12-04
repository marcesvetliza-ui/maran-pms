import {render,screen} from '@testing-library/react';
import {it,expect} from 'vitest';
import {SupportExecutionDetails} from './support-execution-details';
const base={id:'synthetic-case',status:'failed',execution:{revision:'a'.repeat(40),finishedAt:'2026-11-08T20:00:00Z',outcome:'failed',failureCode:'codex_turn_failed',tokens:0,calls:0,stages:[]}};
it('does not present incomplete provider usage as proof of zero cost',()=>{
 render(<SupportExecutionDetails ticket={{...base,execution:{...base.execution,usageIncomplete:true}} as any}/>);
 expect(screen.getByText(/Tokens registrados \(parcial\)/)).toBeInTheDocument();
 expect(screen.getByText(/no demuestra costo cero/)).toBeInTheDocument();
 expect(screen.getByText(/codex_turn_failed/)).toBeInTheDocument();
});
it('identifies the requested model while explicitly leaving the effective model unverified',()=>{
 render(<SupportExecutionDetails ticket={{...base,investigator:{engine:'codex',requestedModel:'synthetic-test-model',effectiveModel:null,providerTurns:1,inputTokens:0,cachedInputTokens:0,outputTokens:0}} as any}/>);
 expect(screen.getByText(/modelo solicitado: synthetic-test-model/)).toBeInTheDocument();
 expect(screen.getByText(/El registro no incluye la identificación del modelo efectivo/)).toBeInTheDocument();
});
it('shows the effective model reported by Responses',()=>{
 render(<SupportExecutionDetails ticket={{...base,investigator:{engine:'codex',requestedModel:'requested-model',effectiveModel:'reported-model',providerTurns:3,inputTokens:100,cachedInputTokens:0,outputTokens:20}} as any}/>);
 expect(screen.getByText(/Modelo informado: reported-model/)).toBeInTheDocument();
 expect(screen.queryByText(/El proveedor no informó/)).not.toBeInTheDocument();
});
it('shows a recorded investigation duration without inventing it for historical records',()=>{
 const view=render(<SupportExecutionDetails ticket={{...base,execution:{...base.execution,elapsedMs:1750}} as any}/>);
 expect(screen.getByText('Duración de la investigación: 1,8 s')).toBeInTheDocument();
 view.rerender(<SupportExecutionDetails ticket={base as any}/>);
 expect(screen.queryByText(/Duración de la investigación/)).not.toBeInTheDocument();
});
it('separates a reviewed hypothesis from a confirmed cause and reports the recorded reading closure',()=>{
 render(<SupportExecutionDetails ticket={{...base,report:{certainty:'hipotesis'},execution:{...base.execution,outcome:'complete',researchClosure:'token_reserve'}} as any}/>);
 expect(screen.getByText('Informe revisado; la causa sigue sin confirmar.')).toBeInTheDocument();
 expect(screen.getByText(/Se cerraron las lecturas para reservar tokens/)).toBeInTheDocument();
 expect(screen.queryByText('Revisión completada.')).not.toBeInTheDocument();
});
it('does not display arbitrary provider text as a reading closure',()=>{
 render(<SupportExecutionDetails ticket={{...base,execution:{...base.execution,researchClosure:'provider-private-text'}} as any}/>);
 expect(screen.queryByText(/provider-private-text/)).not.toBeInTheDocument();
 expect(screen.queryByText(/Se cerraron las lecturas/)).not.toBeInTheDocument();
});
it('shows only a recorded validation code and never arbitrary provider text',()=>{
 const stage={stage:'validation',outcome:'invalid',tokens:0,totalTokens:200,elapsedMs:0,validationCode:'unread_citation'};
 const view=render(<SupportExecutionDetails ticket={{...base,execution:{...base.execution,stages:[stage]}} as any}/>);
 expect(screen.getByText(/Una cita incluyó líneas que no habían sido leídas/)).toBeInTheDocument();
 view.rerender(<SupportExecutionDetails ticket={{...base,execution:{...base.execution,stages:[{...stage,validationCode:'provider-private-text'}]}} as any}/>);
 expect(screen.queryByText(/provider-private-text/)).not.toBeInTheDocument();
 expect(screen.queryByText(/Una cita incluyó/)).not.toBeInTheDocument();
});

it('shows a recorded provider output limit with known consumption',()=>{
 render(<SupportExecutionDetails ticket={{...base,execution:{...base.execution,failureCode:'codex_protocol',tokens:7000,usageIncomplete:false,providerFailure:{reason:'output_limit',status:'incomplete',incompleteReason:'max_output_tokens'}}} as any}/>);
 expect(screen.getByText(/alcanzó el límite de salida antes de completarse/)).toBeInTheDocument();
 expect(screen.getByText(/Tokens consumidos: 7000/)).toBeInTheDocument();
 expect(screen.queryByText(/no demuestra costo cero/)).not.toBeInTheDocument();
});

it('leaves a historical generic protocol failure unexplained rather than guessing an output limit',()=>{
 render(<SupportExecutionDetails ticket={{...base,execution:{...base.execution,failureCode:'codex_protocol',usageIncomplete:true}} as any}/>);
 expect(screen.getByText(/Este intento no guardó el motivo específico/)).toBeInTheDocument();
 expect(screen.queryByText(/alcanzó el límite de salida/)).not.toBeInTheDocument();
 expect(screen.getByText(/El registro de este intento no contiene el consumo completo/)).toBeInTheDocument();
});
