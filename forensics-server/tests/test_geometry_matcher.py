"""Execute the exact owned numerical functions without loading a solver on CI."""
import ast
import pathlib
import unittest
import numpy as np

source=pathlib.Path(__file__).parents[1]/'geometry_child.py'
tree=ast.parse(source.read_text())
selected=[node for node in tree.body if isinstance(node,ast.FunctionDef) and node.name=='descriptor_matches']
assert len(selected)==1
namespace={'np':np}
exec(compile(ast.Module(body=selected,type_ignores=[]),str(source),'exec'),namespace)
match=namespace['descriptor_matches']


def descriptor(values):
    a=np.zeros((len(values),128),np.float32);a[:,0]=values;return a


class ExactMatcher(unittest.TestCase):
    def test_distance_ratio_and_mutual_are_separate_retained_masks(self):
        candidate,ratio,mutual,distance=match(descriptor([0,.1,9]),descriptor([0,10,30]),.8)
        self.assertEqual(candidate.tolist(),[[0,0],[1,0],[2,1]])
        self.assertEqual(ratio.tolist(),[True,True,True])
        self.assertEqual(mutual.tolist(),[True,False,True])
        np.testing.assert_allclose(distance,[[0,100],[.01,98.01],[1,81]],rtol=1e-5,atol=1e-5)

    def test_equal_zero_and_nonzero_ties_cannot_pass_ratio(self):
        for target in ([0,0],[1,-1]):
            _,ratio,_,_=match(descriptor([0]),descriptor(target),.8)
            self.assertEqual(ratio.tolist(),[False])

    def test_threshold_changes_acceptance_without_changing_candidates(self):
        a=descriptor([4]);b=descriptor([0,10]);low=match(a,b,.5);high=match(a,b,.8)
        np.testing.assert_array_equal(low[0],high[0]);self.assertFalse(low[1][0]);self.assertTrue(high[1][0])

    def test_empty_or_single_target_abstains(self):
        for a,b in [(descriptor([]),descriptor([1,2])),(descriptor([1]),descriptor([2]))]:
            candidate,ratio,mutual,distances=match(a,b,.8)
            self.assertEqual(candidate.shape,(0,2));self.assertEqual(distances.shape,(0,2));self.assertEqual(len(ratio),0);self.assertEqual(len(mutual),0)

    def test_nonfinite_wrong_shape_and_unbounded_inputs_refuse(self):
        bad=[np.zeros((4097,128),np.float32),np.zeros((1,127),np.float32),np.zeros((1,128),np.float64),np.full((1,128),np.nan,np.float32)]
        for value in bad:
            with self.assertRaises(ValueError):match(value,descriptor([0,1]),.8)

if __name__=='__main__':unittest.main()

class SourceIdentity(unittest.TestCase):
    def test_selection_decisions_are_not_part_of_original_identity(self):
        import copy
        nodes=[node for node in tree.body if isinstance(node,ast.Assign) and any(isinstance(t,ast.Name) and t.id=='SOURCE_KEYS' for t in node.targets) or isinstance(node,ast.FunctionDef) and node.name in ('source_identity','restore_rejected')]
        space={'copy':copy};exec(compile(ast.Module(body=nodes,type_ignores=[]),str(source),'exec'),space)
        original={k:'fixture-'+k for k in space['SOURCE_KEYS']};original['width']=64;original['height']=32
        rejected={**original,'selected':False,'rejectionReasons':['manually excluded'],'measurements':{},'sceneSegment':0,'masks':[],'selectionOrder':0}
        self.assertEqual(space['source_identity'](rejected),original)
        result={'frames':[]};space['restore_rejected'](result,{'frames':[rejected]})
        self.assertEqual(result['frames'][0]['sourceIdentity'],original)
        self.assertEqual(result['frames'][0]['state'],'rejected')
        self.assertEqual(result['frames'][0]['reasons'],['manually excluded'])
        self.assertIsNone(result['frames'][0]['camera'])
