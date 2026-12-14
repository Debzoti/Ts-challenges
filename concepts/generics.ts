// make the func generics so it cna get and set any type of datatypes 

function state<T>(initialState: T): [ () => T, (newState: T) => void] { //wha it does is return a tuple of the current state and a function to set the state
  let state : T = initialState;
  const setState = (newState: T) => {
    state = newState;
  };
  return [() => state, setState];
}

// usage
const [getState, setState] = state<string>("initial");
setState("new state");
console.log(getState());

const [getState2, setState2] = state<number>(0);
setState2(1);
console.log(getState2());

//overriding inferred generics datatypes
const [getState3, setState3] = state<number | null>(null);
setState3(1);
console.log(getState3());