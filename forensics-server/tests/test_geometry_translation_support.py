"""Competing-model evidence and actual path qualification, without a solver load."""
import ast
import pathlib
import unittest

import numpy as np

from test_geometry_math import analyze, fixture

ROOT=pathlib.Path(__file__).resolve().parents[1]


class TranslationSupport(unittest.TestCase):
    def setUp(self):
        names={'translation_pair_support','translation_discrimination'}
        tree=ast.parse((ROOT/'geometry_child.py').read_text())
        self.space={'np':np}
        exec(compile(ast.Module(body=[n for n in tree.body if isinstance(n,ast.FunctionDef) and n.name in names],type_ignores=[]),str(ROOT/'geometry_child.py'),'exec'),self.space)
        self.pair=self.space['translation_pair_support'];self.graph=self.space['translation_discrimination']

    def record(self,a,b,count,available=True):
        return {'frameA':a,'frameB':b,'translationSupport':{'available':available,'essentialReferenceOutsideHomographyCount':count if available else None,'maskArray':a+'_'+b}}

    def test_masks_require_all_three_actual_correspondence_owners(self):
        accepted=np.array([[0,1],[1,2],[2,3],[3,4]])
        arrays={};result=self.pair(accepted,{(0,1),(1,2),(3,4)},[True,True,True,False],[True,False,False,False],'pair',arrays)
        self.assertEqual(result['essentialReferenceOutsideHomographyCount'],1)
        np.testing.assert_array_equal(arrays[result['maskArray']],[False,True,False,False])

    def test_missing_or_failed_homography_does_not_mean_zero_homography_support(self):
        for e,h in [(None,[False]*20),([True]*20,None),(None,None)]:
            accepted=np.column_stack([np.arange(20),np.arange(20)]);arrays={}
            result=self.pair(accepted,set(map(tuple,accepted)),e,h,'pair',arrays)
            self.assertFalse(result['available']);self.assertIsNone(result['essentialReferenceOutsideHomographyCount'])
            self.assertEqual(arrays[result['maskArray']].size,0)
            record={'frameA':'a','frameB':'b','translationSupport':result}
            self.assertTrue(self.graph(['a','b'],[record],15,None,'assumed')['ambiguous'])

    def test_mismatched_mask_order_lengths_refuse(self):
        with self.assertRaises(ValueError):self.pair(np.array([[0,0],[1,1]]),{(0,0)},[True],[False,False],'pair',{})

    def test_reference_minimum_and_connected_graph_allow_strong_unknown_intrinsics(self):
        for mode in ['assumed','estimated']:
            records=[self.record('a','b',15),self.record('b','c',18)]
            result=self.graph(['a','b','c'],records,15,None,mode)
            self.assertFalse(result['ambiguous']);self.assertTrue(result['connected']);self.assertEqual(result['components'],[['a','b','c']])
            self.assertEqual(result['minimumInliers'],15);self.assertEqual(len(result['edges']),2)
            records[0]=self.record('a','b',14)
            self.assertTrue(self.graph(['a','b','c'],records,15,None,mode)['ambiguous'])

    def test_disconnected_or_foreign_support_cannot_cover_missing_registered_cameras(self):
        records=[self.record('a','b',40),self.record('c','d',40),self.record('d','foreign',50)]
        result=self.graph(['a','b','c','d'],records,15,None,'assumed')
        self.assertTrue(result['ambiguous']);self.assertEqual(result['components'],[['a','b'],['c','d']])
        self.assertEqual(len(result['edges']),2)

    def test_planar_config_alone_neither_grants_nor_refuses_translation_support(self):
        records=[self.record('a','b',15)];records[0]['config']='PLANAR'
        self.assertFalse(self.graph(['a','b'],records,15,None,'assumed')['ambiguous'])
        records[0]['config']='CALIBRATED';records[0]['translationSupport']['essentialReferenceOutsideHomographyCount']=0
        self.assertTrue(self.graph(['a','b'],records,15,None,'assumed')['ambiguous'])

    def test_acquired_calibration_is_explicit_conditional_authority_not_a_mode_name(self):
        calibration={'source':'Synthetic acquired calibration claim','uncertaintyPixels':1.}
        result=self.graph(['a','b'],[self.record('a','b',0)],15,calibration,'analyst-calibration')
        self.assertFalse(result['required']);self.assertFalse(result['ambiguous']);self.assertFalse(result['connected'])
        self.assertEqual(result['calibrationClaim']['source'],calibration['source'])
        self.assertEqual(result['calibrationClaim']['uncertaintyPixels'],1.)
        self.assertTrue(self.graph(['a','b'],[],15,None,'analyst-calibration')['ambiguous'])

    def test_wrong_intrinsics_arc_fit_retained_but_physical_path_becomes_unknown(self):
        solution=fixture('arc');unqualified=analyze(solution)
        self.assertEqual(unqualified['classification']['label'],'arc-like')
        ids=[f['id'] for f in solution['frames']]
        evidence=self.graph(ids,[self.record(a,b,9) for a,b in zip(ids,ids[1:])],15,None,'assumed')
        self.assertTrue(evidence['ambiguous'])
        # Execute the actual production ambiguity-application statements, not a
        # separately implemented test version of the guard.
        tree=ast.parse((ROOT/'geometry_child.py').read_text());solve=next(n for n in tree.body if isinstance(n,ast.FunctionDef) and n.name=='solve')
        guards=[n for n in solve.body if isinstance(n,ast.If) and any(isinstance(v,ast.Constant) and v.value=='calibration-homography-ambiguity' for v in ast.walk(n))]
        self.assertEqual(len(guards),1)
        scope={'registered':set(ids),'rotation_observation':None,'translation_evidence':evidence,'degenerate':solution['support']['degeneracies']}
        exec(compile(ast.Module(body=guards,type_ignores=[]),str(ROOT/'geometry_child.py'),'exec'),scope)
        result=analyze(solution)
        self.assertEqual(result['classification']['label'],'insufficient-evidence')
        self.assertEqual(result['classification']['candidate'],'arc-like')
        self.assertEqual(result['models'],unqualified['models'])
        self.assertEqual(len(result['observed']),12)
        self.assertTrue(any('calibration-homography-ambiguity' in reason for reason in result['classification']['reasons']))

    def test_existing_rotation_only_result_does_not_gain_translation_ambiguity(self):
        solution=fixture('rotation');ids=[f['id'] for f in solution['frames']]
        evidence=self.graph(ids,[],15,None,'assumed')
        tree=ast.parse((ROOT/'geometry_child.py').read_text());solve=next(n for n in tree.body if isinstance(n,ast.FunctionDef) and n.name=='solve')
        guards=[n for n in solve.body if isinstance(n,ast.If) and any(isinstance(v,ast.Constant) and v.value=='calibration-homography-ambiguity' for v in ast.walk(n))]
        exec(compile(ast.Module(body=guards,type_ignores=[]),str(ROOT/'geometry_child.py'),'exec'),{'registered':set(),'rotation_observation':{'accepted':True},'translation_evidence':evidence,'degenerate':solution['support']['degeneracies']})
        self.assertEqual(analyze(solution)['classification']['label'],'rotation-dominant')
        self.assertTrue(all(f['camera']['center'] is None for f in solution['frames']))

    def test_actual_guard_preserves_strong_assumed_and_conditional_calibrated_paths(self):
        tree=ast.parse((ROOT/'geometry_child.py').read_text());solve=next(n for n in tree.body if isinstance(n,ast.FunctionDef) and n.name=='solve')
        guards=[n for n in solve.body if isinstance(n,ast.If) and any(isinstance(v,ast.Constant) and v.value=='calibration-homography-ambiguity' for v in ast.walk(n))]
        for calibrated in [False,True]:
            solution=fixture('arc');ids=[f['id'] for f in solution['frames']]
            for frame in solution['frames']:frame['camera']['intrinsicsSource']['status']='known' if calibrated else 'assumed'
            calibration={'source':'Synthetic acquired claim','uncertaintyPixels':1.} if calibrated else None
            records=[] if calibrated else [self.record(a,b,15) for a,b in zip(ids,ids[1:])]
            evidence=self.graph(ids,records,15,calibration,'analyst-calibration' if calibrated else 'assumed')
            exec(compile(ast.Module(body=guards,type_ignores=[]),str(ROOT/'geometry_child.py'),'exec'),{'registered':set(ids),'rotation_observation':None,'translation_evidence':evidence,'degenerate':solution['support']['degeneracies']})
            self.assertEqual(analyze(solution)['classification']['label'],'arc-like')


if __name__=='__main__':unittest.main()
