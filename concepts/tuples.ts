// create coordibnate functon to execute additon and multiplication vioa tupels 
type Point3D = [number, number, number];

function addPoints(a: Point3D, b: Point3D): Point3D {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

function multiplyPoints(a: Point3D, b: Point3D): Point3D {
  return [a[0] * b[0], a[1] * b[1], a[2] * b[2]];
}


console.log(addPoints([1, 2, 3], [4, 5, 6]))
console.log(multiplyPoints([1, 2, 3], [4, 5, 6]))



//create acustm hook via using tuples 
//lets create a usestate hook via using tuples
// stringstate func wcijc xna be initialize with intiakl state and can be set with another param func via tuplea 

function stringstate(initialState: string): [ () => string, (newState: string) => void] { //wha it does is return a tuple of the current state and a function to set the state
  let state : string = initialState;
  const setState = (newState: string) => {
    state = newState;
  };
  return [() => state, setState];
}

// const [getState, setState] = stringstate("initial");
// console.log(getState());
// setState("new state");
// console.log(getState());
